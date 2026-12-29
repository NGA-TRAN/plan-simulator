// Run as a physical-plan example in the pinned DataFusion checkout. See README.md.
use std::sync::Arc;
use arrow::array::{Array, StringArray};
use arrow::datatypes::{DataType, Field, Schema};
use arrow::record_batch::RecordBatch;
use datafusion_physical_plan::{coalesce::LimitedBatchCoalescer, metrics::Time, repartition::BatchPartitioner};
use serde_json::json;

fn make_batch(keys: &str) -> RecordBatch {
    let schema = Arc::new(Schema::new(vec![Field::new("key", DataType::Utf8, false)]));
    let values: Vec<String> = keys.chars().map(|c| c.to_string()).collect();
    RecordBatch::try_new(schema, vec![Arc::new(StringArray::from(values))]).unwrap()
}
fn keys(batch: &RecordBatch) -> String {
    let a = batch.column(0).as_any().downcast_ref::<StringArray>().unwrap();
    (0..a.len()).map(|i| a.value(i)).collect()
}
fn main() {
    let mut routing = Vec::new();
    for input in 0..2 {
        let mut p = BatchPartitioner::new_round_robin_partitioner(3, Time::new(), input, 2);
        let mut outputs = Vec::new();
        for _ in 0..6 {
            p.partition(make_batch("ABCABC"), |output, b| { assert_eq!(keys(&b), "ABCABC"); outputs.push(output); Ok(()) }).unwrap();
        }
        routing.push(outputs);
    }
    let cases = vec![vec!["AB", "CD", "EFG"], vec!["ABCDEFGH"], vec!["ABC", "DEFG"], vec!["AB", "CD", "EFGH"]];
    let assembly: Vec<_> = cases.iter().map(|pieces| {
        let mut c = LimitedBatchCoalescer::new(make_batch("").schema(), 6, None);
        let mut out = Vec::new();
        for piece in pieces { c.push_batch(make_batch(piece)).unwrap(); while let Some(b) = c.next_completed_batch() { out.push(keys(&b)); } }
        c.finish().unwrap(); while let Some(b) = c.next_completed_batch() { out.push(keys(&b)); }
        json!({"pieces": pieces, "output": out})
    }).collect();
    println!("{}", serde_json::to_string_pretty(&json!({
        "engine": "DataFusion 55.2.0", "commit": "500744d5c25499055e3b2ca46b022bc425989203",
        "scope": "Native BatchPartitioner round-robin and LimitedBatchCoalescer; no concurrent execution or native hash fixture",
        "roundRobin": routing, "assembly": assembly
    })).unwrap());
}
