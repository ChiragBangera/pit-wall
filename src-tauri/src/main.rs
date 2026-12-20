#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod updates;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
async fn save_csv(app: tauri::AppHandle, filename: String, csv: String) -> Result<(), String> {
    if !filename.ends_with(".csv") || filename.contains(['/', '\\']) {
        return Err("Invalid export name".into());
    }
    if let Some(target) = app
        .dialog()
        .file()
        .add_filter("Lap telemetry", &["csv"])
        .set_file_name(filename)
        .blocking_save_file()
    {
        let path = target.into_path().map_err(|e| e.to_string())?;
        std::fs::write(path, csv).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    // The engine client can be constructed before the updater initializes its TLS provider.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(updates::Updates::default())
        .setup(|app| {
            app.manage(engine::Engine::start(app.handle())?);
            updates::schedule(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine::api_request,
            updates::check_for_updates,
            updates::update_status,
            updates::restart_to_update,
            save_csv
        ])
        .build(tauri::generate_context!())
        .expect("Could not launch Pit Wall");
    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            app.state::<engine::Engine>().stop();
            updates::install(app);
        }
    });
}
