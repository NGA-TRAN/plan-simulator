//! Fixed whole-file scans for the range example, without an optimizer or metrics.
use std::fs;
use std::io::Write;
use std::sync::Arc;

use arrow::array::{Array, AsArray};
use arrow::datatypes::{DataType, Field, Int32Type, Schema};
use arrow::record_batch::RecordBatch;
use datafusion::DATAFUSION_VERSION;
use datafusion::prelude::{SessionConfig, SessionContext};
use datafusion_datasource::PartitionedFile;
use datafusion_datasource::file_groups::FileGroup;
use datafusion_datasource::file_scan_config::FileScanConfigBuilder;
use datafusion_datasource::source::DataSourceExec;
use datafusion_datasource_csv::source::CsvSource;
use datafusion_execution::object_store::ObjectStoreUrl;
use datafusion_physical_plan::collect_partitioned;
use serde_json::json;

fn write_file(id: usize) -> std::io::Result<PartitionedFile> {
    let path = std::env::current_dir()?.join(format!("F{id}.csv"));
    let mut file = fs::File::create_new(&path)?;
    writeln!(file, "file_id,key")?;
    let first = (id - 1) * 4;
    for key in first..first + 4 {
        for _ in 0..25 {
            writeln!(file, "{id},{key}")?;
        }
    }
    Ok(PartitionedFile::new(
        path.to_str().unwrap(),
        file.metadata()?.len(),
    ))
}

// Store the file ID once only after verifying every returned row in this batch.
fn record(batch: RecordBatch) -> (i32, Vec<i32>) {
    let ids = batch.column(0).as_primitive::<Int32Type>();
    let keys = batch.column(1).as_primitive::<Int32Type>();
    assert_eq!(ids.null_count() + keys.null_count(), 0);
    let id = ids.value(0);
    assert!(ids.values().iter().all(|&value| value == id));
    (id, keys.values().to_vec())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    assert_eq!(DATAFUSION_VERSION, "56.0.0");
    let files = (1..=12).map(write_file).collect::<Result<Vec<_>, _>>()?;
    let schema = Arc::new(Schema::new(vec![
        Field::new("file_id", DataType::Int32, false),
        Field::new("key", DataType::Int32, false),
    ]));
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let _guard = runtime.enter();
    let mut config = SessionConfig::new()
        .with_batch_size(50)
        .with_target_partitions(4);
    config
        .options_mut()
        .execution
        .enable_file_stream_work_stealing = false;
    let context = SessionContext::new_with_config(config);
    let task = context.task_ctx();
    let settings = task.session_config();
    let mut runs = vec![];
    for (id, groups) in [
        ("unordered", [[1, 5, 2, 6, 3, 4], [7, 11, 8, 12, 9, 10]]),
        ("sorted", [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]]),
    ] {
        let source = Arc::new(CsvSource::new(schema.clone()));
        let scan = FileScanConfigBuilder::new(ObjectStoreUrl::local_filesystem(), source)
            .with_file_groups(
                groups
                    .iter()
                    .map(|group| {
                        FileGroup::new(group.iter().map(|i| files[i - 1].clone()).collect())
                    })
                    .collect(),
            )
            .build();
        let plan = DataSourceExec::from_data_source(scan);
        let partitions = runtime.block_on(collect_partitioned(plan, task.clone()))?;
        let streams: Vec<_> = partitions
            .into_iter()
            .map(|stream| stream.into_iter().map(record).collect::<Vec<_>>())
            .collect();
        runs.push(json!({ "id": id, "groups": groups, "streams": streams }));
    }
    println!(
        "{}",
        json!({
            "datafusion": DATAFUSION_VERSION,
            "workStealing": settings.options().execution.enable_file_stream_work_stealing,
            "batchSize": settings.batch_size(),
            "targetPartitions": settings.target_partitions(),
            "runs": runs,
        })
    );
    Ok(())
}
