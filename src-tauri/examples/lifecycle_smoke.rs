use std::fs;

use filenest_lib::{
    model::{OperationStatus, ScanRequest},
    operations, planner, scanner,
    store::Store,
};
use serde_json::json;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let workspace = tempfile::tempdir()?;
    let root = workspace.path().join("selected-folder");
    fs::create_dir(&root)?;
    fs::write(root.join("report.pdf"), b"verified duplicate bytes")?;
    fs::write(root.join("report-copy.pdf"), b"verified duplicate bytes")?;
    fs::write(root.join("فاتورة.txt"), b"unicode filename")?;

    let scan = scanner::scan(ScanRequest {
        roots: vec![root.clone()],
        include_hidden: false,
        stale_days: 180,
        large_file_threshold: 1024,
    })?;
    assert_eq!(scan.total_files, 3);
    assert_eq!(scan.duplicate_groups.len(), 1);

    let store = Store::open(workspace.path().join("app-data").join("filenest.db"))?;
    store.save_scan(&scan)?;
    assert_eq!(store.search("فاتورة", 10)?.len(), 1);

    let plan = planner::build_plan(&scan)?;
    store.save_plan(&plan)?;
    let action = plan
        .actions
        .first()
        .ok_or("the lifecycle plan should contain an action")?;
    let execution = operations::execute_plan(&store, &plan, std::slice::from_ref(&action.id))?;
    assert_eq!(execution.completed, 1);
    assert!(!action.source.exists());
    assert!(action.destination.exists());

    let reverted = operations::undo_operation(&store, &execution.entries[0].id)?;
    assert_eq!(reverted.status, OperationStatus::Reverted);
    assert!(action.source.exists());
    assert!(!action.destination.exists());

    println!(
        "{}",
        serde_json::to_string_pretty(&json!({
            "scanFiles": scan.total_files,
            "duplicateGroups": scan.duplicate_groups.len(),
            "searchHits": 1,
            "plannedActions": plan.actions.len(),
            "executed": execution.completed,
            "undoStatus": reverted.status,
            "fileLoss": false
        }))?
    );
    Ok(())
}
