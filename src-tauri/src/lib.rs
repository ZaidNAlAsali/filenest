pub mod error;
mod known_folders;
pub mod model;
pub mod operations;
pub mod planner;
pub mod scanner;
pub mod store;

use parking_lot::RwLock;
use tauri::{Manager, State};

use model::{
    AppSettings, CleanupPlan, ExecutePlanRequest, ExecutionReport, JournalEntry, KnownFolder,
    ScanRequest, ScanResult, SearchHit,
};
use store::Store;

struct AppState {
    latest_scan: RwLock<Option<ScanResult>>,
    store: Store,
}

#[tauri::command]
fn get_known_folders() -> Vec<KnownFolder> {
    known_folders::discover_known_folders()
}

#[tauri::command]
async fn scan_folders(
    request: ScanRequest,
    state: State<'_, AppState>,
) -> std::result::Result<ScanResult, String> {
    let store = state.store.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let result = scanner::scan(request)?;
        store.save_scan(&result)?;
        Ok::<_, error::FileNestError>(result)
    })
    .await
    .map_err(|_| "The scan worker stopped unexpectedly".to_string())?
    .map_err(|error| error.to_string())?;
    *state.latest_scan.write() = Some(result.clone());
    Ok(result)
}

#[tauri::command]
fn get_latest_scan(state: State<'_, AppState>) -> std::result::Result<Option<ScanResult>, String> {
    if let Some(scan) = state.latest_scan.read().clone() {
        return Ok(Some(scan));
    }
    state.store.latest_scan().map_err(|error| error.to_string())
}

#[tauri::command]
async fn create_cleanup_plan(
    state: State<'_, AppState>,
) -> std::result::Result<CleanupPlan, String> {
    let store = state.store.clone();
    let scan = state
        .latest_scan
        .read()
        .clone()
        .or_else(|| store.latest_scan().ok().flatten())
        .ok_or_else(|| "Scan at least one folder before creating a cleanup plan".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let plan = planner::build_plan(&scan)?;
        store.save_plan(&plan)?;
        Ok::<_, error::FileNestError>(plan)
    })
    .await
    .map_err(|_| "The cleanup planner stopped unexpectedly".to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn execute_cleanup_plan(
    request: ExecutePlanRequest,
    state: State<'_, AppState>,
) -> std::result::Result<ExecutionReport, String> {
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plan = store.load_plan(&request.plan_id)?.ok_or_else(|| {
            error::FileNestError::InvalidRequest("The cleanup plan was not found".to_string())
        })?;
        operations::execute_plan(&store, &plan, &request.action_ids)
    })
    .await
    .map_err(|_| "The cleanup worker stopped unexpectedly".to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn search_files(
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> std::result::Result<Vec<SearchHit>, String> {
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || store.search(&query, limit.unwrap_or(50)))
        .await
        .map_err(|_| "The search worker stopped unexpectedly".to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_activity(
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> std::result::Result<Vec<JournalEntry>, String> {
    state
        .store
        .list_journal(limit.unwrap_or(100))
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn undo_cleanup_operation(
    journal_id: String,
    state: State<'_, AppState>,
) -> std::result::Result<JournalEntry, String> {
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || operations::undo_operation(&store, &journal_id))
        .await
        .map_err(|_| "The undo worker stopped unexpectedly".to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> std::result::Result<AppSettings, String> {
    state
        .store
        .get_settings()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn save_settings(
    settings: AppSettings,
    state: State<'_, AppState>,
) -> std::result::Result<(), String> {
    state
        .store
        .save_settings(&settings)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn clear_local_scan_data(state: State<'_, AppState>) -> std::result::Result<(), String> {
    state
        .store
        .clear_scan_data()
        .map_err(|error| error.to_string())?;
    *state.latest_scan.write() = None;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_directory = app.path().app_data_dir()?;
            let store = Store::open(data_directory.join("filenest.db"))
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            operations::recover_pending(&store)
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            let latest_scan = store
                .latest_scan()
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            app.manage(AppState {
                latest_scan: RwLock::new(latest_scan),
                store,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_known_folders,
            scan_folders,
            get_latest_scan,
            create_cleanup_plan,
            execute_cleanup_plan,
            search_files,
            list_activity,
            undo_cleanup_operation,
            get_settings,
            save_settings,
            clear_local_scan_data
        ])
        .run(tauri::generate_context!())
        .expect("error while running FileNest");
}
