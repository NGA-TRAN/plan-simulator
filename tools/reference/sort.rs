// Native SortExec reference: full in-memory sort of one partition, no fetch.
use arrow::{
    array::{Array, Int32Array, StringArray},
    compute::SortOptions,
    datatypes::{DataType, Field, Schema, SchemaRef},
    record_batch::RecordBatch,
};
use datafusion_common::{Result, tree_node::TreeNodeRecursion};
use datafusion_execution::{TaskContext, config::SessionConfig};
use datafusion_physical_expr::{LexOrdering, PhysicalExpr, PhysicalSortExpr, expressions::col};
use datafusion_physical_plan::{
    DisplayAs, DisplayFormatType, ExecutionPlan, PlanProperties, SendableRecordBatchStream,
    displayable, sorts::sort::SortExec, stream::RecordBatchStreamAdapter, test::TestMemoryExec,
};
use futures::StreamExt;
use serde_json::{Value, json};
use std::{
    fmt,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
};

const KEYS: [Option<i32>; 12] = [
    Some(7),
    Some(3),
    None,
    Some(5),
    Some(1),
    Some(5),
    Some(9),
    Some(2),
    Some(4),
    Some(8),
    Some(3),
    Some(6),
];

/// Counts input batches and records end of input, so each output can report
/// how much input SortExec had consumed when it emitted.
#[derive(Debug)]
struct Observed {
    input: Arc<dyn ExecutionPlan>,
    consumed: Arc<AtomicUsize>,
    ended: Arc<AtomicBool>,
}
impl DisplayAs for Observed {
    fn fmt_as(&self, _: DisplayFormatType, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "ObservedFixture")
    }
}
impl ExecutionPlan for Observed {
    fn name(&self) -> &str {
        "ObservedFixture"
    }
    fn properties(&self) -> &Arc<PlanProperties> {
        self.input.properties()
    }
    fn children(&self) -> Vec<&Arc<dyn ExecutionPlan>> {
        vec![&self.input]
    }
    fn apply_expressions(
        &self,
        _: &mut dyn FnMut(&Arc<dyn PhysicalExpr>) -> Result<TreeNodeRecursion>,
    ) -> Result<TreeNodeRecursion> {
        Ok(TreeNodeRecursion::Continue)
    }
    fn with_new_children(
        self: Arc<Self>,
        _: Vec<Arc<dyn ExecutionPlan>>,
    ) -> Result<Arc<dyn ExecutionPlan>> {
        Ok(self)
    }
    fn execute(&self, p: usize, ctx: Arc<TaskContext>) -> Result<SendableRecordBatchStream> {
        let consumed = self.consumed.clone();
        let ended = self.ended.clone();
        let inner = self.input.execute(p, ctx)?;
        let stream = futures::stream::unfold(Some(inner), move |state| {
            let consumed = consumed.clone();
            let ended = ended.clone();
            async move {
                let mut inner = state?;
                match inner.next().await {
                    Some(item) => {
                        if item.is_ok() {
                            consumed.fetch_add(1, Ordering::SeqCst);
                        }
                        Some((item, Some(inner)))
                    }
                    None => {
                        ended.store(true, Ordering::SeqCst);
                        None
                    }
                }
            }
        });
        Ok(Box::pin(RecordBatchStreamAdapter::new(
            self.schema(),
            stream,
        )))
    }
}

fn letter_value(i: usize) -> String {
    let letter = (b'a' + (i % KEYS.len()) as u8) as char;
    let cycle = i / KEYS.len();
    if cycle == 0 {
        letter.to_string()
    } else {
        format!("{letter}{}", cycle + 1)
    }
}

fn input_batches(schema: &SchemaRef, batches: usize, rows_per_batch: usize) -> Vec<RecordBatch> {
    (0..batches)
        .map(|b| {
            let rows: Vec<usize> = (b * rows_per_batch..(b + 1) * rows_per_batch).collect();
            RecordBatch::try_new(
                schema.clone(),
                vec![
                    Arc::new(Int32Array::from(
                        rows.iter()
                            .map(|i| KEYS[i % KEYS.len()])
                            .collect::<Vec<_>>(),
                    )),
                    Arc::new(StringArray::from(
                        rows.iter().map(|i| letter_value(*i)).collect::<Vec<_>>(),
                    )),
                ],
            )
            .unwrap()
        })
        .collect()
}

fn batch_rows(batch: &RecordBatch) -> Vec<Value> {
    let k = batch
        .column(0)
        .as_any()
        .downcast_ref::<Int32Array>()
        .unwrap();
    let v = batch
        .column(1)
        .as_any()
        .downcast_ref::<StringArray>()
        .unwrap();
    (0..batch.num_rows())
        .map(|r| {
            json!({
                "k": if k.is_null(r) { Value::Null } else { json!(k.value(r)) },
                "v": v.value(r),
            })
        })
        .collect()
}

async fn sort_case(direction: &str, batches: usize, rows_per_batch: usize) -> Value {
    let schema = Arc::new(Schema::new(vec![
        Field::new("k", DataType::Int32, true),
        Field::new("v", DataType::Utf8, false),
    ]));
    let input = input_batches(&schema, batches, rows_per_batch);
    let consumed = Arc::new(AtomicUsize::new(0));
    let ended = Arc::new(AtomicBool::new(false));
    let observed = Arc::new(Observed {
        input: Arc::new(TestMemoryExec::try_new(&[input], schema.clone(), None).unwrap()),
        consumed: consumed.clone(),
        ended: ended.clone(),
    });
    let descending = direction == "desc";
    let ordering = LexOrdering::new(vec![PhysicalSortExpr::new(
        col("k", &schema).unwrap(),
        SortOptions {
            descending,
            nulls_first: descending,
        },
    )])
    .unwrap();
    let plan = SortExec::new(ordering, observed);
    let context = Arc::new(
        TaskContext::default()
            .with_session_config(SessionConfig::new().with_batch_size(rows_per_batch)),
    );
    let mut stream = plan.execute(0, context).unwrap();
    let mut outputs = Vec::new();
    while let Some(batch) = stream.next().await {
        let batch = batch.unwrap();
        outputs.push(json!({
            "inputBatchesConsumed": consumed.load(Ordering::SeqCst),
            "inputEnded": ended.load(Ordering::SeqCst),
            "rows": batch_rows(&batch),
        }));
    }
    json!({
        "direction": direction,
        "inputBatches": batches,
        "rowsPerBatch": rows_per_batch,
        "plan": displayable(&plan).one_line().to_string().trim(),
        "outputs": outputs,
    })
}

#[tokio::main]
async fn main() {
    let mut cases = Vec::new();
    for direction in ["asc", "desc"] {
        for rows_per_batch in 1..=4 {
            for batches in 0..=6 {
                cases.push(sort_case(direction, batches, rows_per_batch).await);
            }
        }
    }
    println!(
        "{}",
        serde_json::to_string_pretty(&json!({
            "engine": "DataFusion 55.2.0",
            "commit": "500744d5c25499055e3b2ca46b022bc425989203",
            "scope": "Native SortExec full sort of one partition: nullable Int32 key ASC NULLS LAST / DESC NULLS FIRST, batch_size equal to input rows per batch, unbounded memory pool, no fetch. Records input batches consumed and EOF at each output. Tie order is observed, not a contract.",
            "cases": cases,
        }))
        .unwrap()
    );
}
