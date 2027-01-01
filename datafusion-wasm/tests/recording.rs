use plan_sim_datafusion::run_blocking;
use serde_json::{Value, json};

fn record(sql: &str, options: &Value) -> Value {
    let out: Value = serde_json::from_str(&run_blocking(sql, &options.to_string())).unwrap();
    assert!(out.get("error").is_none(), "{}", out["error"]);
    out
}

fn output(out: &Value, partition: usize, field: &str) -> Vec<Value> {
    let root = out["nodes"].as_array().unwrap().last().unwrap();
    let mut values = vec![];
    let mut ended = false;
    for event in out["events"].as_array().unwrap() {
        if event["event"] == "poll"
            && event["node"] == root["node"]
            && event["partition"] == partition
        {
            if let Some(rows) = event["rows"].as_array() {
                values.extend(rows.iter().map(|row| row[field].clone()));
            }
            ended |= event["result"] == "end";
        }
    }
    assert!(ended, "root partition {partition} was not drained");
    values
}

const SCAN: &str = "SELECT id, amount FROM t";

#[test]
fn ordered_sort_preserves_batches_and_limits_each_partition_before_eof() {
    let mut options = limit_options();
    options.as_object_mut().unwrap().remove("limitLesson");
    options["drainSort"] = json!(true);
    options["orderedSortInput"] = json!(true);
    let sql = format!("{SCAN} ORDER BY id");
    let full = record(&sql, &options);
    assert_eq!(full["nodes"][1]["sort"]["inputOrdered"], true);
    let polls = |out: &Value| {
        out["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["event"] == "poll" && e["partition"] == 0)
            .map(|e| {
                (
                    e["node"].as_u64().unwrap(),
                    e["rows"].as_array().map(Vec::len),
                )
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(
        polls(&full),
        [
            (0, Some(2)),
            (1, Some(2)),
            (0, Some(2)),
            (1, Some(2)),
            (0, None),
            (1, None)
        ]
    );
    let limited = record(&format!("{sql} LIMIT 1"), &options);
    assert_eq!(output(&limited, 0, "id"), ["1"]);
    assert_eq!(output(&limited, 1, "id"), ["5"]);
    assert_eq!(polls(&limited), [(0, Some(2)), (1, Some(1)), (1, None)]);
    options["tables"]["t"]["partitions"][0][1][0]["id"] = json!(0);
    assert!(run_blocking(&sql, &options.to_string()).contains("not ordered"));
}

fn limit_options() -> Value {
    json!({
        "targetPartitions": 2,
        "tables": {"t": {
            "columns": [{"name": "id", "type": "int32"}, {"name": "amount", "type": "int32"}],
            "partitions": [
                [[{"id": 1}, {"id": 2}], [{"id": 3}, {"id": 4}]],
                [[{"id": 5}, {"id": 6}]]
            ]
        }},
        "limitLesson": {"kind": "local", "skip": 0, "fetch": 1}
    })
}

#[test]
fn local_limit_drains_each_partition_without_a_gather() {
    let out = record(SCAN, &limit_options());
    let nodes = out["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 2, "{}", out["plan"]);
    assert_eq!(nodes[0]["name"], "DataSourceExec");
    assert_eq!(nodes[1]["name"], "LocalLimitExec");
    assert_eq!(nodes[1]["limit"], json!({"skip": 0, "fetch": 1}));
    assert_eq!(nodes[1]["partitions"], 2);
    assert_eq!(output(&out, 0, "id"), ["1"]);
    assert_eq!(output(&out, 1, "id"), ["5"]);
}

#[test]
fn global_limit_skips_across_batches_with_optional_fetch() {
    let mut options = limit_options();
    options["tables"]["t"]["partitions"] = json!([options["tables"]["t"]["partitions"][0]]);
    for (fetch, expected) in [
        (json!(null), vec!["2", "3", "4"]),
        (json!(2), vec!["2", "3"]),
        (json!(0), vec![]),
    ] {
        options["limitLesson"] = json!({"kind": "global", "skip": 1, "fetch": fetch});
        let out = record(SCAN, &options);
        let nodes = out["nodes"].as_array().unwrap();
        assert_eq!(nodes.len(), 2, "{}", out["plan"]);
        assert_eq!(nodes[1]["name"], "GlobalLimitExec");
        assert_eq!(nodes[1]["partitions"], 1);
        assert_eq!(nodes[1]["limit"], json!({"skip": 1, "fetch": fetch}));
        assert_eq!(output(&out, 0, "id"), expected);
    }
}

#[test]
fn rejects_invalid_limit_settings_instead_of_changing_the_plan() {
    let mut options = limit_options();
    for (limit, message) in [
        (json!({"kind": "local", "skip": 1, "fetch": 2}), "skip=0"),
        (json!({"kind": "local", "skip": 0, "fetch": null}), "fetch"),
        (
            json!({"kind": "global", "skip": 0, "fetch": 2}),
            "single input partition",
        ),
        (json!({"kind": "other", "skip": 0, "fetch": 2}), "kind"),
    ] {
        options["limitLesson"] = limit;
        let out: Value = serde_json::from_str(&run_blocking(SCAN, &options.to_string())).unwrap();
        assert!(out["error"].as_str().unwrap().contains(message), "{out}");
    }
}

#[test]
fn drains_partition_topk_instead_of_merging() {
    let sql = "SELECT k, v FROM t ORDER BY k ASC LIMIT 1";
    for count in 1..=4 {
        // Decreasing minima let each partition beat the shared TopK threshold.
        let partitions: Vec<_> = (0..count)
            .rev()
            .map(|k| json!([[{"k": 10 + k}, {"k": k}]]))
            .collect();
        let mut options = json!({
            "targetPartitions": count,
            "tables": {"t": {
                "columns": [{"name": "k", "type": "int32"}, {"name": "v", "type": "utf8"}],
                "partitions": partitions
            }},
            "drainSort": true
        });
        let out = record(sql, &options);
        let nodes = out["nodes"].as_array().unwrap();
        assert_eq!(nodes.len(), 2, "{}", out["plan"]);
        assert_eq!(nodes[0]["name"], "DataSourceExec");
        assert_eq!(nodes[1]["name"], "SortExec(TopK)");
        assert_eq!(nodes[1]["sort"]["fetch"], 1);
        assert_eq!(nodes[1]["partitions"], count);
        for p in 0..count {
            assert_eq!(output(&out, p, "k"), [(count - p - 1).to_string()]);
        }
        if count > 1 {
            options["drainSort"] = json!(false);
            let merged = record(sql, &options);
            assert_eq!(merged["nodes"][2]["name"], "SortPreservingMergeExec");
            assert_eq!(merged["nodes"][2]["merge"], json!({"fetch": 1}));
            assert_eq!(output(&merged, 0, "k"), ["0"]);

            let full = record("SELECT k, v FROM t ORDER BY k ASC", &options);
            assert_eq!(full["nodes"][1]["sort"].get("fetch"), Some(&Value::Null));
            assert_eq!(full["nodes"][2]["merge"], json!({"fetch": null}));
        }
    }
}
