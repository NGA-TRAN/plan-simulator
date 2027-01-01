//! Record DataFusion 56 physical operator events for interactive lessons.
use datafusion::{
    arrow::{
        array::{Array, ArrayRef, BooleanArray, Float64Array, Int32Array, Int64Array, StringArray},
        datatypes::{DataType, Field, Schema, SchemaRef},
        record_batch::RecordBatch,
        util::display::array_value_to_string,
    },
    common::{
        DataFusionError, NullEquality, Result,
        tree_node::{Transformed, TreeNode, TreeNodeRecursion},
    },
    datasource::MemTable,
    execution::{
        TaskContext,
        memory_pool::{MemoryConsumer, MemoryPool, MemoryReservation, UnboundedMemoryPool},
        runtime_env::RuntimeEnvBuilder,
    },
    physical_expr::{expressions::Column, utils::collect_columns},
    physical_plan::{
        DisplayAs, DisplayFormatType, ExecutionPlan, ExecutionPlanProperties, PhysicalExpr,
        PlanProperties, RecordBatchStream, SendableRecordBatchStream,
        aggregates::{AggregateExec, AggregateMode},
        displayable,
        joins::HashJoinExec,
        limit::{GlobalLimitExec, LocalLimitExec},
        projection::ProjectionExec,
        sorts::{sort::SortExec, sort_preserving_merge::SortPreservingMergeExec},
    },
    prelude::{SessionConfig, SessionContext},
};
use datafusion_datasource::{memory::MemorySourceConfig, source::DataSourceExec};
use futures::{Stream, StreamExt, future::try_join_all};
use serde_json::{Value, json};
use std::{
    fmt,
    pin::Pin,
    sync::{Arc, Mutex},
    task::{Context, Poll},
};

/// Every recorded event, in the one order this single-threaded run produced.
#[derive(Debug, Clone, Default)]
struct Log(Arc<Mutex<Vec<Value>>>);
impl Log {
    fn push(&self, mut event: Value) {
        let mut events = self.0.lock().unwrap();
        event["seq"] = json!(events.len());
        events.push(event);
    }
}

#[derive(Debug)]
struct Observed {
    inner: Arc<dyn ExecutionPlan>,
    node: usize,
    log: Log,
}
impl DisplayAs for Observed {
    fn fmt_as(&self, t: DisplayFormatType, f: &mut fmt::Formatter) -> fmt::Result {
        self.inner.fmt_as(t, f)
    }
}
impl ExecutionPlan for Observed {
    fn name(&self) -> &str {
        self.inner.name()
    }
    fn properties(&self) -> &Arc<PlanProperties> {
        self.inner.properties()
    }
    fn apply_expressions(
        &self,
        _: &mut dyn FnMut(&Arc<dyn PhysicalExpr>) -> Result<TreeNodeRecursion>,
    ) -> Result<TreeNodeRecursion> {
        Ok(TreeNodeRecursion::Continue)
    }
    fn children(&self) -> Vec<&Arc<dyn ExecutionPlan>> {
        vec![&self.inner]
    }
    fn with_new_children(
        self: Arc<Self>,
        children: Vec<Arc<dyn ExecutionPlan>>,
    ) -> Result<Arc<dyn ExecutionPlan>> {
        Ok(Arc::new(Observed {
            inner: children[0].clone(),
            node: self.node,
            log: self.log.clone(),
        }))
    }
    fn execute(
        &self,
        partition: usize,
        ctx: Arc<TaskContext>,
    ) -> Result<SendableRecordBatchStream> {
        self.log
            .push(json!({"event": "execute", "node": self.node, "partition": partition}));
        Ok(Box::pin(ObservedStream {
            inner: self.inner.execute(partition, ctx)?,
            node: self.node,
            partition,
            log: self.log.clone(),
        }))
    }
}

struct ObservedStream {
    inner: SendableRecordBatchStream,
    node: usize,
    partition: usize,
    log: Log,
}
impl Stream for ObservedStream {
    type Item = Result<RecordBatch>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let (node, partition) = (self.node, self.partition);
        self.log
            .push(json!({"event": "poll-start", "node": node, "partition": partition}));
        let result = self.inner.poll_next_unpin(cx);
        let outcome = match &result {
            Poll::Pending => json!({"result": "pending"}),
            Poll::Ready(None) => json!({"result": "end"}),
            Poll::Ready(Some(Err(e))) => json!({"result": "error", "error": e.to_string()}),
            Poll::Ready(Some(Ok(batch))) => json!({"result": "batch", "rows": rows(batch)}),
        };
        let mut event = json!({"event": "poll", "node": node, "partition": partition});
        event
            .as_object_mut()
            .unwrap()
            .extend(outcome.as_object().unwrap().clone());
        self.log.push(event);
        result
    }
}
impl RecordBatchStream for ObservedStream {
    fn schema(&self) -> SchemaRef {
        self.inner.schema()
    }
}

fn rows(batch: &RecordBatch) -> Vec<Value> {
    (0..batch.num_rows())
        .map(|r| {
            let row = batch
                .schema()
                .fields()
                .iter()
                .zip(batch.columns())
                .map(|(field, column)| {
                    let value = if column.is_null(r) {
                        Value::Null
                    } else {
                        json!(array_value_to_string(column, r).unwrap())
                    };
                    (field.name().clone(), value)
                })
                .collect();
            Value::Object(row)
        })
        .collect()
}

#[derive(Debug)]
struct RecordingPool {
    inner: UnboundedMemoryPool,
    log: Log,
}
impl RecordingPool {
    fn record(&self, event: &str, consumer: &str, bytes: usize) {
        self.log
            .push(json!({"event": event, "consumer": consumer, "bytes": bytes}));
    }
}
impl fmt::Display for RecordingPool {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "RecordingPool")
    }
}
impl MemoryPool for RecordingPool {
    fn name(&self) -> &str {
        "RecordingPool"
    }
    fn register(&self, consumer: &MemoryConsumer) {
        self.inner.register(consumer);
        self.record("memory-register", consumer.name(), 0);
    }
    fn unregister(&self, consumer: &MemoryConsumer) {
        self.inner.unregister(consumer);
        self.record("memory-unregister", consumer.name(), 0);
    }
    fn grow(&self, reservation: &MemoryReservation, additional: usize) {
        self.inner.grow(reservation, additional);
        self.record("memory-grow", reservation.consumer().name(), additional);
    }
    fn shrink(&self, reservation: &MemoryReservation, shrink: usize) {
        self.inner.shrink(reservation, shrink);
        self.record("memory-shrink", reservation.consumer().name(), shrink);
    }
    fn try_grow(&self, reservation: &MemoryReservation, additional: usize) -> Result<()> {
        self.inner.try_grow(reservation, additional)?;
        self.record("memory-grow", reservation.consumer().name(), additional);
        Ok(())
    }
    fn reserved(&self) -> usize {
        self.inner.reserved()
    }
}

/// One column of `rows`, read by the field's name. Missing or null values are
/// nulls.
fn column(field: &Field, rows: &[Value]) -> ArrayRef {
    let values = rows.iter().map(|row| &row[field.name()]);
    match field.data_type() {
        DataType::Int32 => Arc::new(
            values
                .map(|v| v.as_i64().map(|n| n as i32))
                .collect::<Int32Array>(),
        ),
        DataType::Int64 => Arc::new(values.map(Value::as_i64).collect::<Int64Array>()),
        DataType::Float64 => Arc::new(values.map(Value::as_f64).collect::<Float64Array>()),
        DataType::Boolean => Arc::new(values.map(Value::as_bool).collect::<BooleanArray>()),
        _ => Arc::new(values.map(Value::as_str).collect::<StringArray>()),
    }
}

/// A memory table from JSON:
/// `{"columns": [{"name": "k", "type": "int32", "nullable": true}, ...],
///   "batches": [...]}` for one partition, or `"partitions": [[...], ...]` for
/// several. Types are int32, int64, float64, utf8 and boolean; columns are
/// nullable unless `"nullable": false`.
fn memory_table(name: &str, spec: &Value) -> Result<MemTable> {
    let invalid = |what: String| DataFusionError::Plan(format!("table {name}: {what}"));
    let fields = spec["columns"]
        .as_array()
        .ok_or_else(|| invalid("missing columns".into()))?
        .iter()
        .map(|c| {
            let column = c["name"]
                .as_str()
                .ok_or_else(|| invalid("a column has no name".into()))?;
            let data_type = match c["type"].as_str() {
                Some("int32") => DataType::Int32,
                Some("int64") => DataType::Int64,
                Some("float64") => DataType::Float64,
                Some("utf8") => DataType::Utf8,
                Some("boolean") => DataType::Boolean,
                other => return Err(invalid(format!("unsupported type {other:?} for {column}"))),
            };
            Ok(Field::new(
                column,
                data_type,
                c["nullable"].as_bool().unwrap_or(true),
            ))
        })
        .collect::<Result<Vec<_>>>()?;
    let schema = Arc::new(Schema::new(fields));
    let parse_batches = |value: &Value| -> Result<Vec<RecordBatch>> {
        value
            .as_array()
            .ok_or_else(|| invalid("missing batches".into()))?
            .iter()
            .map(|batch| {
                let rows = batch
                    .as_array()
                    .ok_or_else(|| invalid("a batch is not a list of rows".into()))?;
                let columns = schema.fields().iter().map(|f| column(f, rows)).collect();
                Ok(RecordBatch::try_new(schema.clone(), columns)?)
            })
            .collect()
    };
    let partitions = if let Some(parts) = spec.get("partitions") {
        parts
            .as_array()
            .ok_or_else(|| invalid("partitions is not a list".into()))?
            .iter()
            .map(parse_batches)
            .collect::<Result<Vec<_>>>()?
    } else {
        vec![parse_batches(&spec["batches"])?]
    };
    MemTable::try_new(schema, partitions)
}

/// Session settings for one run, from JSON such as
/// `{"targetPartitions": 2, "batchSize": 4, "tables": {"t": ...},
///   "config": {"datafusion.optimizer.repartition_joins": "false"}}`.
/// Missing fields keep DataFusion's defaults; see `memory_table` for tables.
/// DataFusion panics on a batch size of 0, and a panic stops the wasm module for
/// the rest of the page, so values below 1 are an error here.
fn session_config(options: &Value) -> Result<SessionConfig> {
    let at_least_one = |name: &str| -> Result<Option<usize>> {
        match options[name].as_u64() {
            Some(0) => Err(datafusion::error::DataFusionError::Plan(format!(
                "{name} must be at least 1"
            ))),
            n => Ok(n.map(|n| n as usize)),
        }
    };
    let mut config = SessionConfig::new();
    if let Some(n) = at_least_one("targetPartitions")? {
        config = config.with_target_partitions(n);
    }
    if let Some(n) = at_least_one("batchSize")? {
        config = config.with_batch_size(n);
    }
    if let Some(entries) = options["config"].as_object() {
        for (key, value) in entries {
            let value = value
                .as_str()
                .ok_or_else(|| DataFusionError::Plan(format!("config {key} must be a string")))?;
            config.options_mut().set(key, value)?;
        }
    }
    Ok(config)
}

/// Row JSON is keyed by field name and contains display strings. Only expose
/// keys whose equality can be explained without guessing a column or a cast.
fn join_column<'a>(expr: &dyn PhysicalExpr, schema: &'a Schema) -> Option<&'a str> {
    let column = (expr as &dyn std::any::Any).downcast_ref::<Column>()?;
    let field = schema.fields().get(column.index())?;
    if !matches!(
        field.data_type(),
        DataType::Int32 | DataType::Int64 | DataType::Boolean | DataType::Utf8 | DataType::Utf8View
    ) || schema
        .fields()
        .iter()
        .filter(|f| f.name() == field.name())
        .count()
        != 1
    {
        return None;
    }
    Some(field.name())
}

/// Extracts structured operator metadata from a typed `ExecutionPlan` node so
/// the UI does not have to regex-parse `display` strings.
fn operator_metadata(plan: &dyn ExecutionPlan) -> Option<(&'static str, Value)> {
    let any = plan as &dyn std::any::Any;
    if let Some(limit) = any.downcast_ref::<LocalLimitExec>() {
        return Some(("limit", json!({"skip": 0, "fetch": limit.fetch()})));
    }
    if let Some(limit) = any.downcast_ref::<GlobalLimitExec>() {
        return Some((
            "limit",
            json!({"skip": limit.skip(), "fetch": limit.fetch()}),
        ));
    }
    if let Some(merge) = any.downcast_ref::<SortPreservingMergeExec>() {
        return Some(("merge", json!({"fetch": merge.fetch()})));
    }
    if let Some(sort) = any.downcast_ref::<SortExec>() {
        let exprs: Vec<Value> = sort
            .expr()
            .iter()
            .map(|e| {
                let col = (e.expr.as_ref() as &dyn std::any::Any).downcast_ref::<Column>();
                json!({
                    "index": col.map(|c| c.index()),
                    "name": col.map(|c| c.name()).unwrap_or(""),
                    "descending": e.options.descending,
                })
            })
            .collect();
        let ordered = sort
            .input()
            .equivalence_properties()
            .ordering_satisfy(sort.expr().clone())
            .ok();
        return Some((
            "sort",
            json!({"exprs": exprs, "fetch": sort.fetch(), "inputOrdered": ordered}),
        ));
    }
    if let Some(proj) = any.downcast_ref::<ProjectionExec>() {
        let exprs: Vec<Value> = proj
            .expr()
            .iter()
            .map(|p| {
                if let Some(col) = (p.expr.as_ref() as &dyn std::any::Any).downcast_ref::<Column>()
                {
                    json!({
                        "kind": "column",
                        "output": p.alias,
                        "inputs": [col.name()],
                    })
                } else {
                    let mut seen = Vec::new();
                    for col in collect_columns(&p.expr) {
                        let name = col.name().to_string();
                        if !seen.contains(&name) {
                            seen.push(name);
                        }
                    }
                    json!({
                        "kind": "computed",
                        "output": p.alias,
                        "inputs": seen,
                    })
                }
            })
            .collect();
        return Some(("projection", json!({ "exprs": exprs })));
    }
    if let Some(agg) = any.downcast_ref::<AggregateExec>() {
        let mode = match agg.mode() {
            AggregateMode::Partial | AggregateMode::PartialReduce => "partial",
            AggregateMode::Final | AggregateMode::FinalPartitioned => "final",
            AggregateMode::Single | AggregateMode::SinglePartitioned => "single",
        };
        let group_by: Vec<Value> = agg
            .group_expr()
            .expr()
            .iter()
            .map(|(expr, name)| {
                let col = (expr.as_ref() as &dyn std::any::Any).downcast_ref::<Column>();
                json!({
                    "index": col.map(|c| c.index()).unwrap_or(0),
                    "name": name,
                })
            })
            .collect();
        let aggr_fns: Vec<String> = agg
            .aggr_expr()
            .iter()
            .map(|e| e.fun().name().to_string())
            .collect();
        return Some((
            "aggregate",
            json!({
                "mode": mode,
                "groupBy": group_by,
                "aggrFns": aggr_fns,
            }),
        ));
    }
    if let Some(join) = any.downcast_ref::<HashJoinExec>() {
        let left = join.left().schema();
        let right = join.right().schema();
        let keys: Option<Vec<Value>> = join
            .on()
            .iter()
            .map(|(build, probe)| {
                let build = join_column(build.as_ref(), &left)?;
                let probe = join_column(probe.as_ref(), &right)?;
                Some(json!({"build": build, "probe": probe}))
            })
            .collect();
        return Some((
            "hashJoin",
            json!({
                "joinType": format!("{:?}", join.join_type()),
                "mode": format!("{:?}", join.mode),
                "keys": keys,
                "nullsEqual": join.null_equality() == NullEquality::NullEqualsNull,
                "hasResidual": join.filter().is_some(),
                "dynamicFilterAttached": !join.dynamic_expressions_produced().is_empty(),
            }),
        ));
    }
    None
}

/// Declare the fixture's verified local order after optimization, keeping
/// SortExec in the physical plan so its streaming paths can be observed.
fn ordered_sort(sort: &SortExec) -> Result<Arc<dyn ExecutionPlan>> {
    let unsupported = || {
        DataFusionError::Plan("orderedSortInput needs one sort column over a memory scan".into())
    };
    let memory = sort
        .input()
        .downcast_ref::<DataSourceExec>()
        .and_then(|scan| scan.data_source().downcast_ref::<MemorySourceConfig>())
        .ok_or_else(unsupported)?;
    let key = &sort.expr()[0];
    let col = key.expr.downcast_ref::<Column>().ok_or_else(unsupported)?;
    if sort.expr().len() != 1
        || memory
            .projection()
            .as_ref()
            .is_some_and(|p| p.get(col.index()) != Some(&col.index()))
    {
        return Err(unsupported());
    }
    for (p, batches) in memory.partitions().iter().enumerate() {
        let batch = arrow::compute::concat_batches(&memory.original_schema(), batches)?;
        let values = batch.column(col.index());
        let cmp = arrow_ord::ord::make_comparator(values, values, key.options)?;
        if (1..batch.num_rows()).any(|i| cmp(i - 1, i).is_gt()) {
            return Err(DataFusionError::Plan(format!(
                "Sort input P{p} is not ordered"
            )));
        }
    }
    let source = memory
        .clone()
        .try_with_sort_information(vec![sort.expr().clone()])?;
    Ok(Arc::new(
        SortExec::new(
            sort.expr().clone(),
            DataSourceExec::from_data_source(source),
        )
        .with_preserve_partitioning(sort.preserve_partitioning())
        .with_fetch(sort.fetch()),
    ))
}

/// Select the lesson root after optimization so the limit cannot be pushed
/// into the scan. The normal recording loop drains every output partition.
fn recording_root(plan: Arc<dyn ExecutionPlan>, options: &Value) -> Result<Arc<dyn ExecutionPlan>> {
    let drain_sort = match options.get("drainSort") {
        None => false,
        Some(Value::Bool(value)) => *value,
        _ => return Err(DataFusionError::Plan("drainSort must be a boolean".into())),
    };
    let ordered = match options.get("orderedSortInput") {
        None | Some(Value::Bool(false)) => false,
        Some(Value::Bool(true)) if drain_sort => true,
        _ => {
            return Err(DataFusionError::Plan(
                "orderedSortInput requires drainSort: true".into(),
            ));
        }
    };
    if drain_sort {
        if options.get("limitLesson").is_some() {
            return Err(DataFusionError::Plan(
                "drainSort and limitLesson cannot be combined".into(),
            ));
        }
        let sort = match plan.downcast_ref::<SortPreservingMergeExec>() {
            Some(merge) => Arc::clone(merge.input()),
            None => plan,
        };
        let Some(local) = sort.downcast_ref::<SortExec>() else {
            return Err(DataFusionError::Plan(
                "drainSort requires a SortExec root or a SortPreservingMergeExec over SortExec"
                    .into(),
            ));
        };
        if ordered {
            return ordered_sort(local);
        }
        return Ok(sort);
    }

    let Some(limit) = options.get("limitLesson") else {
        return Ok(plan);
    };
    let count = |field: &str| {
        limit[field]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .ok_or_else(|| {
                DataFusionError::Plan(format!("limitLesson.{field} must be a nonnegative integer"))
            })
    };
    let skip = count("skip")?;
    match limit["kind"].as_str() {
        Some("local") => {
            if skip != 0 {
                return Err(DataFusionError::Plan(
                    "LocalLimitExec requires skip=0".into(),
                ));
            }
            Ok(Arc::new(LocalLimitExec::new(plan, count("fetch")?)))
        }
        Some("global") => {
            if plan.properties().partitioning.partition_count() != 1 {
                return Err(DataFusionError::Plan(
                    "GlobalLimitExec requires a single input partition".into(),
                ));
            }
            let fetch = match limit.get("fetch") {
                Some(Value::Null) => None,
                _ => Some(count("fetch")?),
            };
            Ok(Arc::new(GlobalLimitExec::new(plan, skip, fetch)))
        }
        _ => Err(DataFusionError::Plan(
            "limitLesson.kind must be local or global".into(),
        )),
    }
}

/// Plans `sql`, wraps every plan node, runs it to completion and returns the
/// plan, its nodes and every recorded event as JSON.
pub async fn run(sql: &str, options: &Value) -> Result<Value> {
    let log = Log::default();
    let runtime = RuntimeEnvBuilder::new()
        .with_memory_pool(Arc::new(RecordingPool {
            inner: UnboundedMemoryPool::default(),
            log: log.clone(),
        }))
        .build_arc()?;
    let ctx = SessionContext::new_with_config_rt(session_config(options)?, runtime);
    if let Some(tables) = options["tables"].as_object() {
        for (name, spec) in tables {
            ctx.register_table(name.as_str(), Arc::new(memory_table(name, spec)?))?;
        }
    }
    let plan = ctx.sql(sql).await?.create_physical_plan().await?;
    let plan = recording_root(plan, options)?;
    let mut nodes = vec![];
    let observed = Arc::clone(&plan)
        .transform_up(|node| {
            let children: Vec<usize> = node
                .children()
                .iter()
                .filter_map(|child| {
                    (child.as_ref() as &dyn std::any::Any)
                        .downcast_ref::<Observed>()
                        .map(|o| o.node)
                })
                .collect();
            let id = nodes.len();
            let mut info = json!({
                "node": id,
                "name": node.name(),
                "display": displayable(node.as_ref()).one_line().to_string().trim(),
                "children": children,
                "partitions": node.properties().partitioning.partition_count(),
            });
            if let Some((key, meta)) = operator_metadata(node.as_ref()) {
                info[key] = meta;
            }
            nodes.push(info);
            let wrapped: Arc<dyn ExecutionPlan> = Arc::new(Observed {
                inner: node,
                node: id,
                log: log.clone(),
            });
            Ok(Transformed::yes(wrapped))
        })?
        .data;
    let partition_count = observed.properties().partitioning.partition_count();
    let streams: Vec<_> = (0..partition_count)
        .map(|partition| observed.execute(partition, ctx.task_ctx()))
        .collect::<Result<_>>()?;
    try_join_all(streams.into_iter().map(|mut stream| async move {
        while let Some(batch) = stream.next().await {
            batch?;
        }
        Ok::<(), DataFusionError>(())
    }))
    .await?;
    let events = log.0.lock().unwrap().clone();
    Ok(json!({
        "engineVersion": datafusion::DATAFUSION_VERSION,
        "plan": displayable(plan.as_ref()).indent(false).to_string(),
        "nodes": nodes,
        "events": events,
    }))
}

/// Runs `run` on a current-thread Tokio runtime, so operators that start tasks
/// (such as RepartitionExec) have a runtime in the browser too.
/// `options` is JSON; see `session_config`. Errors come back as `{"error"}`.
pub fn run_blocking(sql: &str, options: &str) -> String {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let recording = serde_json::from_str(options)
        .map_err(|e| datafusion::error::DataFusionError::Plan(format!("invalid options: {e}")))
        .and_then(|options| runtime.block_on(run(sql, &options)));
    match recording {
        Ok(value) => value.to_string(),
        Err(e) => json!({"error": e.to_string()}).to_string(),
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn run_sql(sql: &str, options: &str) -> String {
    run_blocking(sql, options)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emits_structured_operator_metadata() {
        let options = json!({
            "targetPartitions": 1,
            "tables": {
                "orders": {
                    "columns": [
                        {"name": "user_id", "type": "int32"},
                        {"name": "amount", "type": "int32"}
                    ],
                    "batches": [[
                        {"user_id": 1, "amount": 10},
                        {"user_id": 2, "amount": 20}
                    ]]
                },
                "users": {
                    "columns": [
                        {"name": "id", "type": "int32"},
                        {"name": "tier", "type": "utf8"}
                    ],
                    "batches": [[
                        {"id": 1, "tier": "pro"},
                        {"id": 2, "tier": "free"}
                    ]]
                }
            }
        });
        let sql = "SELECT u.tier, COUNT(*) AS orders, SUM(o.amount) AS total
                   FROM orders o INNER JOIN users u ON o.user_id = u.id
                   GROUP BY u.tier ORDER BY total DESC";
        let out: Value = serde_json::from_str(&run_blocking(sql, &options.to_string())).unwrap();
        assert_eq!(out["engineVersion"], "56.0.0");
        let nodes = out["nodes"].as_array().unwrap();

        let proj = nodes
            .iter()
            .find(|n| n["name"] == "ProjectionExec")
            .unwrap();
        assert_eq!(proj["projection"]["exprs"][0]["kind"], "column");
        assert_eq!(proj["projection"]["exprs"][0]["output"], "tier");

        let sort = nodes.iter().find(|n| n["name"] == "SortExec").unwrap();
        assert_eq!(sort["sort"]["exprs"][0]["descending"], true);
        assert_eq!(sort["sort"]["exprs"][0]["index"], 2);

        let agg = nodes.iter().find(|n| n["name"] == "AggregateExec").unwrap();
        assert_eq!(agg["aggregate"]["mode"], "single");
        assert_eq!(agg["aggregate"]["groupBy"][0]["index"], 1);
        assert_eq!(agg["aggregate"]["aggrFns"], json!(["count", "sum"]));

        let join = nodes.iter().find(|n| n["name"] == "HashJoinExec").unwrap();
        assert_eq!(join["hashJoin"]["joinType"], "Inner");
        assert_eq!(join["hashJoin"]["mode"], "CollectLeft");
        assert_eq!(
            join["hashJoin"]["keys"],
            json!([{"build": "user_id", "probe": "id"}])
        );
        assert_eq!(join["hashJoin"]["nullsEqual"], false);
        assert_eq!(join["hashJoin"]["hasResidual"], false);
    }
}
