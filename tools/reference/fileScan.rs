//! Fixed whole-file scans, without an optimizer or metrics.
use std::fs;
use std::io::Write;
use std::sync::Arc;

use arrow::array::{Array, AsArray, Int32Array};
use arrow::datatypes::{DataType, Field, Int32Type, Schema, SchemaRef};
use arrow::ipc::writer::FileWriter;
use arrow::record_batch::RecordBatch;
use datafusion::DATAFUSION_VERSION;
use datafusion::prelude::{SessionConfig, SessionContext};
use datafusion_datasource::PartitionedFile;
use datafusion_datasource::file::FileSource;
use datafusion_datasource::file_groups::FileGroup;
use datafusion_datasource::file_scan_config::FileScanConfigBuilder;
use datafusion_datasource::source::DataSourceExec;
use datafusion_datasource_arrow::source::ArrowSource;
use datafusion_datasource_csv::source::CsvSource;
use datafusion_execution::TaskContext;
use datafusion_execution::object_store::ObjectStoreUrl;
use datafusion_physical_plan::collect_partitioned;
use serde_json::json;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn csv_file(prefix: &str, id: usize, keys: impl Iterator<Item = usize>) -> Result<PartitionedFile> {
    let path = std::env::current_dir()?.join(format!("{prefix}-F{id}.csv"));
    let mut file = fs::File::create_new(&path)?;
    writeln!(file, "file_id,key")?;
    for key in keys {
        writeln!(file, "{id},{key}")?;
    }
    Ok(PartitionedFile::new(
        path.to_str().unwrap(),
        file.metadata()?.len(),
    ))
}

// Keys are zero-based row ordinals within each file, across stored IPC batches.
fn ipc_files(
    prefix: &str,
    schema: &SchemaRef,
    batches: &[&[usize]],
) -> Result<Vec<PartitionedFile>> {
    let mut files = vec![];
    for (index, sizes) in batches.iter().enumerate() {
        let id = index + 1;
        let path = std::env::current_dir()?.join(format!("{prefix}-F{id}.arrow"));
        let mut file = fs::File::create_new(&path)?;
        let mut writer = FileWriter::try_new(&mut file, schema)?;
        let mut keys = 0_i32..;
        for &rows in *sizes {
            writer.write(&RecordBatch::try_new(
                schema.clone(),
                vec![
                    Arc::new(Int32Array::from(vec![id as i32; rows])),
                    Arc::new(Int32Array::from_iter_values(keys.by_ref().take(rows))),
                ],
            )?)?;
        }
        writer.finish()?;
        files.push(PartitionedFile::new(
            path.to_str().unwrap(),
            file.metadata()?.len(),
        ));
    }
    Ok(files)
}

// Store the file ID once only after verifying every returned row in this batch.
fn record(batch: RecordBatch) -> (i32, Vec<i32>) {
    let ids = batch.column(0).as_primitive::<Int32Type>();
    let keys = batch.column(1).as_primitive::<Int32Type>();
    assert_eq!(ids.null_count() + keys.null_count(), 0);
    assert!(
        !ids.is_empty(),
        "unexpected zero-row return in scan fixture"
    );
    let id = ids.value(0);
    assert!(ids.values().iter().all(|&value| value == id));
    (id, keys.values().to_vec())
}

fn main() -> Result<()> {
    assert_eq!(DATAFUSION_VERSION, "56.0.0");
    let files = (1..=12)
        .map(|id| {
            let first = (id - 1) * 4;
            csv_file(
                "range",
                id,
                (first..first + 4).flat_map(|key| std::iter::repeat_n(key, 25)),
            )
        })
        .collect::<Result<Vec<_>>>()?;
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
    let task = SessionContext::new_with_config(config.clone()).task_ctx();
    let settings = task.session_config();
    let csv = || Arc::new(CsvSource::new(schema.clone()));
    let ipc = || Arc::new(ArrowSource::new_file_source(schema.clone()));
    let collect = |task: &Arc<TaskContext>,
                   source: Arc<dyn FileSource>,
                   files: &[PartitionedFile],
                   groups: &[&[usize]]|
     -> Result<Vec<Vec<_>>> {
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
        Ok(partitions
            .into_iter()
            .map(|stream| stream.into_iter().map(record).collect::<Vec<_>>())
            .collect())
    };
    let mut runs = vec![];
    for (id, groups) in [
        ("unordered", [[1, 5, 2, 6, 3, 4], [7, 11, 8, 12, 9, 10]]),
        ("sorted", [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]]),
    ] {
        let streams = collect(&task, csv(), &files, &[&groups[0], &groups[1]])?;
        runs.push(json!({ "id": id, "groups": groups, "streams": streams }));
    }

    let small = SessionContext::new_with_config(config.with_batch_size(4)).task_ctx();
    let uneven: [&[usize]; 3] = [&[1, 2], &[3, 4], &[5]];
    let uniform: [&[usize]; 5] = [&[8]; 5];
    let arrow_files = ipc_files("uniform", &schema, &uniform)?;
    let uneven_streams = collect(&small, ipc(), &arrow_files, &uneven)?;

    // Same rows and groups in both formats. F2 and F5 have a schema but no rows.
    let mixed: [&[usize]; 3] = [&[1, 2, 3], &[4], &[5]];
    let batches: [&[usize]; 5] = [&[2, 7], &[], &[2], &[1], &[]];
    let rows = batches.map(|sizes| sizes.iter().sum::<usize>());
    let csv_files = rows
        .iter()
        .enumerate()
        .map(|(i, &n)| csv_file("mixed", i + 1, 0..n))
        .collect::<Result<Vec<_>>>()?;
    let arrow_files = ipc_files("mixed", &schema, &batches)?;
    let csv_streams = collect(&small, csv(), &csv_files, &mixed)?;
    let ipc_streams = collect(&small, ipc(), &arrow_files, &mixed)?;
    println!(
        "{}",
        json!({
            "datafusion": DATAFUSION_VERSION,
            "workStealing": settings.options().execution.enable_file_stream_work_stealing,
            "batchSize": settings.batch_size(),
            "targetPartitions": settings.target_partitions(),
            "runs": runs,
            "smallScans": {
                "batchSize": small.session_config().batch_size(),
                "unevenIpc": { "groups": uneven, "inputBatches": uniform, "streams": uneven_streams },
                "mixedCsv": { "groups": mixed, "fileRows": rows, "streams": csv_streams },
                "mixedIpc": { "groups": mixed, "inputBatches": batches, "streams": ipc_streams },
            },
        })
    );
    Ok(())
}
