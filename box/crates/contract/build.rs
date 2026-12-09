//! Generates Rust types from the JSON Schema exported by packages/contract.
//! The schema is the single source of truth; never hand-edit the generated code.

#![allow(
    clippy::expect_used,
    clippy::panic,
    reason = "a build script should fail loudly"
)]

use std::{env, fs, path::PathBuf};

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let schema_path = manifest_dir.join("../../../packages/contract/schema/box-v1.json");
    println!("cargo::rerun-if-changed={}", schema_path.display());

    let text = fs::read_to_string(&schema_path).expect("read box-v1.json; run `bun run gen` first");
    let mut json: serde_json::Value = serde_json::from_str(&text).expect("box-v1.json is JSON");

    // typify reads draft-07 style `definitions`; the export uses 2020-12 `$defs`.
    let text = serde_json::to_string(&json)
        .expect("serialise")
        .replace("#/$defs/", "#/definitions/");
    json = serde_json::from_str(&text).expect("re-parse");
    if let Some(obj) = json.as_object_mut() {
        if let Some(defs) = obj.remove("$defs") {
            obj.insert("definitions".into(), defs);
        }
        obj.remove("$schema");
    }

    // Non-negative integers become u64 (typify picks i64 for `minimum: 0` without a format).
    mark_unsigned(&mut json);

    let schema: schemars::schema::RootSchema =
        serde_json::from_value(json).expect("valid JSON Schema");
    let mut space = typify::TypeSpace::new(&typify::TypeSpaceSettings::default());
    space
        .add_root_schema(schema)
        .expect("typify accepts the contract schema");

    let file: syn::File = syn::parse2(space.to_stream().expect("typify renders the contract"))
        .expect("typify output parses");
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("box_v1.rs");
    fs::write(out, prettyplease::unparse(&file)).expect("write generated code");
}

fn mark_unsigned(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Object(map) => {
            let is_int = map.get("type").and_then(serde_json::Value::as_str) == Some("integer");
            let non_negative = map.get("minimum").and_then(serde_json::Value::as_f64) == Some(0.0);
            if is_int && non_negative && !map.contains_key("format") {
                map.insert("format".into(), "uint64".into());
            }
            map.values_mut().for_each(mark_unsigned);
        }
        serde_json::Value::Array(items) => items.iter_mut().for_each(mark_unsigned),
        _ => {}
    }
}
