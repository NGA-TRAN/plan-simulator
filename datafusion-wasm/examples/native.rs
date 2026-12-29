//! Runs the same recording natively, for comparison with the wasm build.
//! Usage: cargo run --release --example native -- "<sql>" '<options json>'
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let sql = args
        .get(1)
        .map_or("SELECT * FROM generate_series(1, 5)", |s| s.as_str());
    let options = args.get(2).map_or("{}", |o| o.as_str());
    println!("{}", plan_sim_datafusion::run_blocking(sql, options));
}
