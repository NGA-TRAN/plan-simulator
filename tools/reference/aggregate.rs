// Native AggregateExec reference. Generated output is reviewed before checking in.
use arrow::{
    array::{Array, Float64Array, StringArray, UInt64Array},
    compute::concat_batches,
    datatypes::{DataType, Field, Schema, SchemaRef},
    record_batch::RecordBatch,
};
use datafusion_common::Result;
use datafusion_execution::{TaskContext, config::SessionConfig};
use datafusion_functions_aggregate::{average::avg_udaf, sum::sum_udaf};
use datafusion_physical_expr::{
    LexOrdering, PhysicalSortExpr, aggregate::AggregateExprBuilder, expressions::col,
};
use datafusion_physical_plan::{
    DisplayAs, DisplayFormatType, ExecutionPlan, PlanProperties, SendableRecordBatchStream,
    aggregates::{AggregateExec, AggregateMode, PhysicalGroupBy},
    stream::RecordBatchStreamAdapter,
    test::TestMemoryExec,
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

#[derive(Debug)]
struct Observed {
    input: Arc<dyn ExecutionPlan>,
    batches: Arc<AtomicUsize>,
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
    fn apply_expressions(
        &self,
        _: &mut dyn FnMut(
            &Arc<dyn datafusion_physical_expr::PhysicalExpr>,
        ) -> Result<datafusion_common::tree_node::TreeNodeRecursion>,
    ) -> Result<datafusion_common::tree_node::TreeNodeRecursion> {
        Ok(datafusion_common::tree_node::TreeNodeRecursion::Continue)
    }
    fn children(&self) -> Vec<&Arc<dyn ExecutionPlan>> {
        vec![&self.input]
    }
    fn with_new_children(
        self: Arc<Self>,
        _: Vec<Arc<dyn ExecutionPlan>>,
    ) -> Result<Arc<dyn ExecutionPlan>> {
        Ok(self)
    }
    fn execute(&self, p: usize, ctx: Arc<TaskContext>) -> Result<SendableRecordBatchStream> {
        let mut stream = self.input.execute(p, ctx)?;
        let batches = self.batches.clone();
        let ended = self.ended.clone();
        let observed = futures::stream::poll_fn(move |cx| {
            let poll = stream.poll_next_unpin(cx);
            match &poll {
                std::task::Poll::Ready(Some(Ok(_))) => {
                    batches.fetch_add(1, Ordering::SeqCst);
                }
                std::task::Poll::Ready(None) => {
                    ended.store(true, Ordering::SeqCst);
                }
                _ => {}
            }
            poll
        });
        Ok(Box::pin(RecordBatchStreamAdapter::new(
            self.schema(),
            observed,
        )))
    }
}
fn raw_schema() -> SchemaRef {
    Arc::new(Schema::new(vec![
        Field::new("key", DataType::Utf8, false),
        Field::new("value", DataType::Float64, false),
    ]))
}
fn raw(rows: &[(String, f64)]) -> RecordBatch {
    RecordBatch::try_new(
        raw_schema(),
        vec![
            Arc::new(StringArray::from(
                rows.iter().map(|r| r.0.as_str()).collect::<Vec<_>>(),
            )),
            Arc::new(Float64Array::from(
                rows.iter().map(|r| r.1).collect::<Vec<_>>(),
            )),
        ],
    )
    .unwrap()
}
fn key(b: &RecordBatch, i: usize) -> String {
    b.column(0)
        .as_any()
        .downcast_ref::<StringArray>()
        .unwrap()
        .value(i)
        .to_string()
}
fn pack(rows: Vec<RecordBatch>, schema: SchemaRef) -> Vec<RecordBatch> {
    rows.chunks(2)
        .map(|r| concat_batches(&schema, r).unwrap())
        .collect()
}
fn context() -> Arc<TaskContext> {
    Arc::new(
        TaskContext::default().with_session_config(
            SessionConfig::new()
                .with_batch_size(2)
                .set_bool("datafusion.execution.enable_migration_aggregate", true)
                .set(
                    "datafusion.execution.skip_partial_aggregation_probe_ratio_threshold",
                    &datafusion_common::ScalarValue::Float64(Some(1.0)),
                ),
        ),
    )
}
fn plan(
    parts: &[Vec<RecordBatch>],
    schema: SchemaRef,
    mode: AggregateMode,
    function: &str,
    sorted: bool,
    batches: Arc<AtomicUsize>,
    ended: Arc<AtomicBool>,
) -> Arc<AggregateExec> {
    let mut source = TestMemoryExec::try_new(parts, schema.clone(), None).unwrap();
    if sorted {
        source = source
            .try_with_sort_information(vec![
                LexOrdering::new(vec![PhysicalSortExpr::new_default(
                    col("key", &schema).unwrap(),
                )])
                .unwrap(),
            ])
            .unwrap();
    }
    let source: Arc<dyn ExecutionPlan> = Arc::new(Observed {
        input: Arc::new(source),
        batches,
        ended,
    });
    let rs = raw_schema();
    let expr = Arc::new(
        AggregateExprBuilder::new(
            if function == "AVG" {
                avg_udaf()
            } else {
                sum_udaf()
            },
            vec![col("value", &rs).unwrap()],
        )
        .schema(rs.clone())
        .alias("result")
        .build()
        .unwrap(),
    );
    Arc::new(
        AggregateExec::try_new(
            mode,
            PhysicalGroupBy::new_single(vec![(col("key", &schema).unwrap(), "key".into())]),
            vec![expr],
            vec![None],
            source,
            rs,
        )
        .unwrap(),
    )
}
fn result_rows(b: &RecordBatch, partial: bool, function: &str) -> Vec<Value> {
    (0..b.num_rows()).map(|i| {
        if partial && function=="AVG" {
            json!({"key":key(b,i),"count":b.column(1).as_any().downcast_ref::<UInt64Array>().unwrap().value(i),"sum":b.column(2).as_any().downcast_ref::<Float64Array>().unwrap().value(i)})
        } else {
            let value=b.column(1).as_any().downcast_ref::<Float64Array>().unwrap().value(i);
            if partial { json!({"key":key(b,i),"sum":value}) } else { json!({"key":key(b,i),"value":value}) }
        }
    }).collect()
}
#[tokio::main]
async fn main() {
    let data: Vec<(String, f64)> = [
        ("A", 10.),
        ("B", 20.),
        ("A", 30.),
        ("C", 5.),
        ("A", 50.),
        ("B", 15.),
        ("C", 7.),
        ("A", 10.),
        ("B", 25.),
    ]
    .into_iter()
    .map(|(k, v)| (k.into(), v))
    .collect();
    let mut cases = Vec::new();
    for function in ["AVG", "SUM"] {
        let initial = vec![
            pack((0..4).map(|i| raw(&data[i..i + 1])).collect(), raw_schema()),
            pack((4..9).map(|i| raw(&data[i..i + 1])).collect(), raw_schema()),
        ];
        let partial = plan(
            &initial,
            raw_schema(),
            AggregateMode::Partial,
            function,
            false,
            Arc::new(AtomicUsize::new(0)),
            Arc::new(AtomicBool::new(false)),
        );
        let state_schema = partial.schema();
        let mut native_states = Vec::new();
        for p in 0..2 {
            let mut stream = partial.execute(p, context()).unwrap();
            while let Some(b) = stream.next().await {
                let b = b.unwrap();
                for i in 0..b.num_rows() {
                    native_states.push(b.slice(i, 1));
                }
            }
        }
        for stage in ["single", "partial", "final"] {
            for partitions in 1..=3 {
                for sorted in [false, true] {
                    let (schema, mut rows) = if stage == "final" {
                        (state_schema.clone(), native_states.clone())
                    } else {
                        (
                            raw_schema(),
                            (0..data.len()).map(|i| raw(&data[i..i + 1])).collect(),
                        )
                    };
                    let mut parts = vec![Vec::new(); partitions];
                    for (i, row) in rows.drain(..).enumerate() {
                        let p = if stage == "partial" {
                            i % partitions
                        } else {
                            (key(&row, 0).as_bytes()[0] - b'A') as usize % partitions
                        };
                        parts[p].push(row);
                    }
                    if sorted {
                        for p in &mut parts {
                            p.sort_by_key(|r| key(r, 0));
                        }
                    }
                    let parts: Vec<_> =
                        parts.into_iter().map(|r| pack(r, schema.clone())).collect();
                    let mode = match (stage, partitions) {
                        ("single", 1) => AggregateMode::Single,
                        ("single", _) => AggregateMode::SinglePartitioned,
                        ("partial", _) => AggregateMode::Partial,
                        ("final", 1) => AggregateMode::Final,
                        _ => AggregateMode::FinalPartitioned,
                    };
                    let consumed = Arc::new(AtomicUsize::new(0));
                    let ended = Arc::new(AtomicBool::new(false));
                    let exec = plan(
                        &parts,
                        schema,
                        mode,
                        function,
                        sorted,
                        consumed.clone(),
                        ended.clone(),
                    );
                    let mut outputs = Vec::new();
                    for p in 0..partitions {
                        consumed.store(0, Ordering::SeqCst);
                        ended.store(false, Ordering::SeqCst);
                        let mut stream = exec.execute(p, context()).unwrap();
                        while let Some(b) = stream.next().await {
                            let b = b.unwrap();
                            if b.num_rows() == 0 {
                                continue;
                            }
                            outputs.push(json!({"partition":p,"inputBatchesConsumed":consumed.load(Ordering::SeqCst),"inputEnded":ended.load(Ordering::SeqCst),"rows":result_rows(&b,stage=="partial",function)}));
                        }
                    }
                    cases.push(json!({"mode":stage,"nativeMode":format!("{mode:?}"),"function":function,"partitions":partitions,"sorted":sorted,"inputBatchRows":2,"outputs":outputs}));
                }
            }
        }
    }
    let weighted_input = vec![
        vec![raw(&[("A".into(), 10.)])],
        vec![raw(&[
            ("A".into(), 20.),
            ("A".into(), 30.),
            ("A".into(), 40.),
        ])],
    ];
    let partial = plan(
        &weighted_input,
        raw_schema(),
        AggregateMode::Partial,
        "AVG",
        false,
        Arc::new(AtomicUsize::new(0)),
        Arc::new(AtomicBool::new(false)),
    );
    let mut states = Vec::new();
    for p in 0..2 {
        let mut s = partial.execute(p, context()).unwrap();
        while let Some(b) = s.next().await {
            states.push(b.unwrap());
        }
    }
    let weighted_states: Vec<_> = states
        .iter()
        .flat_map(|b| result_rows(b, true, "AVG"))
        .collect();
    let final_exec = plan(
        &[states],
        partial.schema(),
        AggregateMode::Final,
        "AVG",
        false,
        Arc::new(AtomicUsize::new(0)),
        Arc::new(AtomicBool::new(false)),
    );
    let mut output = Vec::new();
    let mut s = final_exec.execute(0, context()).unwrap();
    while let Some(b) = s.next().await {
        output.extend(result_rows(&b.unwrap(), false, "AVG"));
    }
    println!("{}",serde_json::to_string_pretty(&json!({"engine":"DataFusion 55.2.0","commit":"500744d5c25499055e3b2ca46b022bc425989203","scope":"Actual grouped AggregateExec: SUM/AVG Single/Partial/Final and partitioned variants; sorted versus unordered; native state schema and input progress at output. No pressure/skip/spill trace or wall-clock claims.","cases":cases,"weightedAverage":{"states":weighted_states,"output":output}})).unwrap());
}
