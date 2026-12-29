// Public DataFusion 55.2 operator references; no private engine dependencies.
use arrow::{
    array::{Array, Int32Array, StringArray, TimestampNanosecondArray},
    datatypes::{DataType, Field, IntervalMonthDayNano, Schema, SchemaRef, TimeUnit},
    record_batch::RecordBatch,
};
use datafusion_common::{
    JoinType, NullEquality, Result, ScalarValue, config::ConfigOptions,
    tree_node::TreeNodeRecursion,
};
use datafusion_execution::TaskContext;
use datafusion_expr::Operator;
use datafusion_physical_expr::{
    PhysicalExpr, ScalarFunctionExpr,
    expressions::{BinaryExpr, col, lit},
};
use datafusion_physical_plan::{
    DisplayAs, DisplayFormatType, ExecutionPlan, PlanProperties, SendableRecordBatchStream,
    buffer::BufferExec,
    joins::{HashJoinExec, PartitionMode},
    projection::ProjectionExec,
    stream::RecordBatchStreamAdapter,
    test::TestMemoryExec,
};
use futures::StreamExt;
use serde_json::{Value, json};
use std::{
    fmt,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::sync::Notify;

#[derive(Debug)]
struct Observed {
    input: Arc<dyn ExecutionPlan>,
    count: Arc<AtomicUsize>,
    notify: Arc<Notify>,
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
        let count = self.count.clone();
        let notify = self.notify.clone();
        let stream = self.input.execute(p, ctx)?.map(move |r| {
            if r.is_ok() {
                count.fetch_add(1, Ordering::SeqCst);
                notify.notify_one();
            }
            r
        });
        Ok(Box::pin(RecordBatchStreamAdapter::new(
            self.schema(),
            stream,
        )))
    }
}
fn source(parts: Vec<Vec<RecordBatch>>, schema: SchemaRef) -> Arc<dyn ExecutionPlan> {
    Arc::new(TestMemoryExec::try_new(&parts, schema, None).unwrap())
}
fn string_at(batch: &RecordBatch, col: usize, row: usize) -> Option<String> {
    let a = batch
        .column(col)
        .as_any()
        .downcast_ref::<StringArray>()
        .unwrap();
    if a.is_null(row) {
        None
    } else {
        Some(a.value(row).into())
    }
}
async fn buffer_cases() -> Vec<Value> {
    let schema = Arc::new(Schema::new(vec![Field::new("id", DataType::Int32, false)]));
    let batches: Vec<_> = (1..=6)
        .map(|i| {
            RecordBatch::try_new(schema.clone(), vec![Arc::new(Int32Array::from(vec![i, i]))])
                .unwrap()
        })
        .collect();
    let bytes = batches[0].get_array_memory_size();
    let mut cases = Vec::new();
    for capacity in [3 * bytes, 1, 0] {
        let count = Arc::new(AtomicUsize::new(0));
        let notify = Arc::new(Notify::new());
        let input = Arc::new(Observed {
            input: source(vec![batches.clone()], schema.clone()),
            count: count.clone(),
            notify: notify.clone(),
        });
        let plan = BufferExec::new(input, capacity);
        let mut stream = plan.execute(0, Arc::new(TaskContext::default())).unwrap();
        let expected = if capacity == 0 {
            6
        } else if capacity == 1 {
            2
        } else {
            4
        };
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while count.load(Ordering::SeqCst) < expected {
                notify.notified().await;
            }
        })
        .await
        .unwrap();
        let before = count.load(Ordering::SeqCst);
        let mut output = Vec::new();
        while let Some(b) = stream.next().await {
            let b = b.unwrap();
            output.push(
                b.column(0)
                    .as_any()
                    .downcast_ref::<Int32Array>()
                    .unwrap()
                    .value(0),
            );
        }
        assert_eq!(before, expected);
        assert_eq!(output, vec![1, 2, 3, 4, 5, 6]);
        cases.push(json!({"capacity":capacity,"batchBytes":bytes,"sourceBatchesBeforeFirstPoll":before,"output":output}));
    }
    cases
}
async fn projection_cases() -> Vec<Value> {
    let schema = Arc::new(Schema::new(vec![
        Field::new("key", DataType::Utf8, false),
        Field::new(
            "timestamp",
            DataType::Timestamp(TimeUnit::Nanosecond, None),
            true,
        ),
        Field::new("value", DataType::Int32, false),
    ]));
    let ts = [Some(-1), Some(0), Some(59), Some(60), Some(61), None];
    let mut cases = Vec::new();
    for preset in ["arithmetic", "date-bin", "select", "time-bin", "empty"] {
        let configurable = preset == "arithmetic" || preset == "date-bin";
        let schema = if preset == "arithmetic" {
            Arc::new(Schema::new(vec![
                Field::new("a", DataType::Int32, false),
                Field::new("b", DataType::Int32, false),
            ]))
        } else {
            schema.clone()
        };
        for width in [30i64, 60, 120] {
            for origin in [0i64, 15] {
                if preset != "time-bin" && (width != 60 || origin != 0) {
                    continue;
                }
                for drop_key in [false, true] {
                    if configurable && drop_key {
                        continue;
                    }
                    for partitions in [1, 2] {
                        let mut parts = vec![Vec::new(); partitions];
                        let row_count = if configurable {
                            partitions * 4 * 2
                        } else {
                            ts.len()
                        };
                        for i in 0..row_count {
                            let t = if preset == "date-bin" {
                                [
                                    Some(-1),
                                    Some(0),
                                    Some(59),
                                    Some(60),
                                    Some(61),
                                    None,
                                    Some(119),
                                    Some(120),
                                ][i % 8]
                            } else {
                                ts[i % ts.len()]
                            };
                            parts[i % partitions].push(
                                RecordBatch::try_new(
                                    schema.clone(),
                                    if preset == "arithmetic" {
                                        vec![
                                            Arc::new(Int32Array::from(vec![i as i32 + 1]))
                                                as Arc<dyn Array>,
                                            Arc::new(Int32Array::from(vec![
                                                [2, 4, 1, 3, 0, -2][i % 6],
                                            ]))
                                                as Arc<dyn Array>,
                                        ]
                                    } else {
                                        vec![
                                            Arc::new(StringArray::from(vec![
                                                ["A", "B", "C"][i % 3],
                                            ])),
                                            Arc::new(TimestampNanosecondArray::from(vec![
                                                t.map(|v| v * 1_000_000_000),
                                            ])),
                                            Arc::new(Int32Array::from(vec![(i as i32 + 1) * 10])),
                                        ]
                                    },
                                )
                                .unwrap(),
                            );
                        }
                        let parts: Vec<Vec<RecordBatch>> = parts
                            .into_iter()
                            .map(|p| {
                                p.chunks(2)
                                    .map(|b| arrow::compute::concat_batches(&schema, b).unwrap())
                                    .collect()
                            })
                            .collect();
                        let reference_parts = configurable.then(|| parts.clone());
                        let mut output_array_sources: Option<Vec<Option<String>>> = None;
                        let count = Arc::new(AtomicUsize::new(0));
                        let input = source(parts, schema.clone());
                        let input: Arc<dyn ExecutionPlan> = if configurable {
                            Arc::new(Observed {
                                input,
                                count: count.clone(),
                                notify: Arc::new(Notify::new()),
                            })
                        } else {
                            input
                        };
                        let mut exprs: Vec<(Arc<dyn PhysicalExpr>, String)> = Vec::new();
                        if preset == "arithmetic" {
                            exprs.push((col("a", &schema).unwrap(), "a".into()));
                            for (op, alias) in
                                [(Operator::Plus, "a + b"), (Operator::Multiply, "a * b")]
                            {
                                exprs.push((
                                    Arc::new(BinaryExpr::new(
                                        col("a", &schema).unwrap(),
                                        op,
                                        col("b", &schema).unwrap(),
                                    )),
                                    alias.into(),
                                ));
                            }
                        }
                        if preset == "select" {
                            exprs.push((col("value", &schema).unwrap(), "reading".into()));
                            if !drop_key {
                                exprs.push((col("key", &schema).unwrap(), "category".into()));
                            }
                        }
                        if preset == "time-bin" || preset == "date-bin" {
                            if !drop_key {
                                exprs.push((col("key", &schema).unwrap(), "key".into()));
                            }
                            let bin = ScalarFunctionExpr::try_new(
                                datafusion_functions::datetime::date_bin(),
                                vec![
                                    lit(ScalarValue::IntervalMonthDayNano(Some(
                                        IntervalMonthDayNano {
                                            months: 0,
                                            days: 0,
                                            nanoseconds: width * 1_000_000_000,
                                        },
                                    ))),
                                    col("timestamp", &schema).unwrap(),
                                    lit(ScalarValue::TimestampNanosecond(
                                        Some(origin * 1_000_000_000),
                                        None,
                                    )),
                                ],
                                &schema,
                                Arc::new(ConfigOptions::default()),
                            )
                            .unwrap();
                            exprs.push((
                                Arc::new(bin),
                                if preset == "date-bin" {
                                    "date_bin(timestamp)"
                                } else {
                                    "window"
                                }
                                .into(),
                            ));
                            exprs.push((
                                col("value", &schema).unwrap(),
                                if preset == "date-bin" {
                                    "value"
                                } else {
                                    "reading"
                                }
                                .into(),
                            ));
                        }
                        let plan = ProjectionExec::try_new(exprs, input).unwrap();
                        let mut outputs = Vec::new();
                        let mut input_batches_at_output = Vec::new();
                        for p in 0..partitions {
                            count.store(0, Ordering::SeqCst);
                            let mut returned = 0;
                            let mut stream =
                                plan.execute(p, Arc::new(TaskContext::default())).unwrap();
                            assert_eq!(count.load(Ordering::SeqCst), 0);
                            while let Some(b) = stream.next().await {
                                let b = b.unwrap();
                                returned += 1;
                                if configurable {
                                    let fetched = count.load(Ordering::SeqCst);
                                    assert_eq!(fetched, returned, "projection must not read ahead");
                                    input_batches_at_output
                                        .push(json!({"partition":p,"batches":fetched}));
                                    // ArrayRef identity proves sharing for retained columns.
                                    // It does not measure byte allocations or all underlying buffers.
                                    let source_batch =
                                        &reference_parts.as_ref().unwrap()[p][returned - 1];
                                    let observed_sources: Vec<Option<String>> = b
                                        .columns()
                                        .iter()
                                        .map(|array| {
                                            source_batch
                                                .columns()
                                                .iter()
                                                .position(|source| Arc::ptr_eq(array, source))
                                                .map(|index| {
                                                    source_batch
                                                        .schema()
                                                        .field(index)
                                                        .name()
                                                        .clone()
                                                })
                                        })
                                        .collect();
                                    if let Some(previous) = &output_array_sources {
                                        assert_eq!(&observed_sources, previous);
                                    } else {
                                        output_array_sources = Some(observed_sources);
                                    }
                                }
                                let columns: Vec<_> = b
                                    .schema()
                                    .fields()
                                    .iter()
                                    .map(|f| f.name().clone())
                                    .collect();
                                let mut rows = Vec::new();
                                for i in 0..b.num_rows() {
                                    let mut cells = serde_json::Map::new();
                                    for (c, name) in columns.iter().enumerate() {
                                        let a = b.column(c);
                                        let v = if a.is_null(i) {
                                            Value::Null
                                        } else {
                                            match a.data_type() {
                                                DataType::Utf8 => json!(
                                                    a.as_any()
                                                        .downcast_ref::<StringArray>()
                                                        .unwrap()
                                                        .value(i)
                                                ),
                                                DataType::Int32 => json!(
                                                    a.as_any()
                                                        .downcast_ref::<Int32Array>()
                                                        .unwrap()
                                                        .value(i)
                                                ),
                                                _ => json!(
                                                    a.as_any()
                                                        .downcast_ref::<TimestampNanosecondArray>()
                                                        .unwrap()
                                                        .value(i)
                                                        / 1_000_000_000
                                                ),
                                            }
                                        };
                                        cells.insert(name.clone(), v);
                                    }
                                    rows.push(cells);
                                }
                                outputs.push(json!({"partition":p,"columns":columns,"rows":rows}));
                            }
                        }
                        let mut case = json!({"preset":preset,"width":width,"origin":origin,"dropKey":drop_key,"partitions":partitions,"outputs":outputs});
                        if configurable {
                            case["batchesPerPartition"] = json!(4);
                            case["inputBatchesAtOutput"] = json!(input_batches_at_output);
                            let expected_sources = if preset == "arithmetic" {
                                vec![Some("a".to_string()), None, None]
                            } else {
                                vec![Some("key".to_string()), None, Some("value".to_string())]
                            };
                            assert_eq!(output_array_sources.as_ref().unwrap(), &expected_sources);
                            case["outputArraySources"] = json!(output_array_sources.unwrap());
                        }
                        cases.push(case);
                    }
                }
            }
        }
    }
    cases
}
async fn join_cases() -> Vec<Value> {
    let schema = Arc::new(Schema::new(vec![
        Field::new("key", DataType::Utf8, true),
        Field::new("id", DataType::Utf8, false),
    ]));
    let mut cases = Vec::new();
    let types = [
        ("inner", JoinType::Inner),
        ("left", JoinType::Left),
        ("right", JoinType::Right),
        ("full", JoinType::Full),
        ("left-semi", JoinType::LeftSemi),
        ("left-anti", JoinType::LeftAnti),
        ("right-semi", JoinType::RightSemi),
        ("right-anti", JoinType::RightAnti),
    ];
    for (mode, partition_mode) in [
        ("partitioned", PartitionMode::Partitioned),
        ("collect-left", PartitionMode::CollectLeft),
    ] {
        for (name, join_type) in types {
            for nulls_equal in [false, true] {
                for partitions in 1..=3 {
                    let mut left = vec![
                        Vec::new();
                        if mode == "collect-left" {
                            1
                        } else {
                            partitions
                        }
                    ];
                    let mut right = vec![Vec::new(); partitions];
                    for (side, keys, parts) in [
                        (
                            "L",
                            vec![Some("A"), Some("A"), Some("B"), Some("C"), None],
                            &mut left,
                        ),
                        (
                            "R",
                            vec![Some("A"), Some("A"), Some("A"), Some("B"), Some("D"), None],
                            &mut right,
                        ),
                    ] {
                        for (i, key) in keys.iter().enumerate() {
                            let p = if mode == "collect-left" {
                                if side == "L" { 0 } else { i % partitions }
                            } else {
                                key.map(|k| (k.as_bytes()[0] - b'A') as usize % partitions)
                                    .unwrap_or(0)
                            };
                            parts[p].push(
                                RecordBatch::try_new(
                                    schema.clone(),
                                    vec![
                                        Arc::new(StringArray::from(vec![*key])),
                                        Arc::new(StringArray::from(vec![format!(
                                            "{side}{}",
                                            i + 1
                                        )])),
                                    ],
                                )
                                .unwrap(),
                            );
                        }
                    }
                    let plan = HashJoinExec::try_new(
                        source(left, schema.clone()),
                        source(right, schema.clone()),
                        vec![(col("key", &schema).unwrap(), col("key", &schema).unwrap())],
                        None,
                        &join_type,
                        None,
                        partition_mode,
                        if nulls_equal {
                            NullEquality::NullEqualsNull
                        } else {
                            NullEquality::NullEqualsNothing
                        },
                        false,
                    )
                    .unwrap();
                    let mut output = Vec::new();
                    for p in 0..partitions {
                        let mut stream = plan.execute(p, Arc::new(TaskContext::default())).unwrap();
                        while let Some(b) = stream.next().await {
                            let b = b.unwrap();
                            for i in 0..b.num_rows() {
                                let (l, r) = if name.starts_with("left-") {
                                    (string_at(&b, 1, i), None)
                                } else if name.starts_with("right-") {
                                    (None, string_at(&b, 1, i))
                                } else {
                                    (string_at(&b, 1, i), string_at(&b, 3, i))
                                };
                                output.push(format!(
                                    "{}|{}",
                                    l.unwrap_or("-".into()),
                                    r.unwrap_or("-".into())
                                ));
                            }
                        }
                    }
                    output.sort();
                    cases.push(json!({"mode":mode,"type":name,"partitions":partitions,"nullsEqual":nulls_equal,"output":output}));
                }
            }
        }
    }
    cases
}
#[tokio::main]
async fn main() {
    println!("{}",serde_json::to_string_pretty(&json!({"engine":"DataFusion 55.2.0","commit":"500744d5c25499055e3b2ca46b022bc425989203","scope":"Native ProjectionExec, DATE_BIN, BufferExec eager reads/oversized/zero capacity, and HashJoinExec row multisets. No private code, native schedule prediction, optimizer or generic-extension conformance.","projection":projection_cases().await,"buffer":buffer_cases().await,"join":join_cases().await})).unwrap());
}
