// Download in the background. Only install a verified bundle during a normal exit.
use serde::Serialize;
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Clone, Default, Serialize)]
pub struct Status {
    state: &'static str,
    version: String,
    progress: Option<u64>,
}

#[derive(Default)]
pub struct Updates {
    status: Mutex<Status>,
    staged: Mutex<Option<(Update, Vec<u8>)>>,
}

#[tauri::command]
pub fn update_status(app: AppHandle) -> Status {
    app.state::<Updates>().status.lock().unwrap().clone()
}

fn is_release_url(url: &str) -> bool {
    url.starts_with("https://github.com/ChiragBangera/pit-wall/releases/download/v")
}

async fn download(app: &AppHandle) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let updates = app.state::<Updates>();
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(600))
        .build()?;
    let release = tokio::time::timeout(Duration::from_secs(20), updater.check()).await?;
    let Some(update) = release? else {
        updates.status.lock().unwrap().state = "current";
        return Ok(());
    };
    if !is_release_url(update.download_url.as_str()) {
        return Err("Unexpected update location".into());
    }
    *updates.status.lock().unwrap() = Status {
        state: "downloading",
        version: update.version.clone(),
        progress: None,
    };
    let mut downloaded = 0;
    let data = update
        .download(
            |n, total| {
                downloaded += n as u64;
                updates.status.lock().unwrap().progress = total
                    .filter(|t| *t > 0)
                    .map(|t| (downloaded * 100 / t).min(100));
            },
            || {},
        )
        .await?;
    *updates.staged.lock().unwrap() = Some((update, data));
    updates.status.lock().unwrap().state = "ready";
    Ok(())
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) {
    let updates = app.state::<Updates>();
    {
        let mut status = updates.status.lock().unwrap();
        if matches!(status.state, "checking" | "downloading" | "ready") {
            return;
        }
        *status = Status {
            state: "checking",
            ..Status::default()
        };
    }
    if let Err(error) = download(&app).await {
        eprintln!("Update check: {error}");
        updates.status.lock().unwrap().state = "unavailable";
    }
}

pub fn schedule(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            check_for_updates(app.clone()).await;
            tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
        }
    });
}

pub fn install(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let pending = updates.staged.lock().unwrap().take();
    if let Some((update, bytes)) = pending {
        if let Err(error) = update.install(bytes) {
            eprintln!("Update installation: {error}");
            if let Ok(root) = app.path().app_data_dir() {
                let _ = std::fs::write(root.join("update-error.log"), error.to_string());
            }
        }
    }
}

#[tauri::command]
pub fn restart_to_update(app: AppHandle) {
    if update_status(app.clone()).state == "ready" {
        app.request_restart();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricts_asset_origin() {
        assert!(is_release_url(
            "https://github.com/ChiragBangera/pit-wall/releases/download/v0.2.1/Pit-Wall.AppImage"
        ));
        assert!(!is_release_url(
            "https://github.com/other/pit-wall/releases/download/v1/foo"
        ));
        assert!(!is_release_url(
            "http://github.com/ChiragBangera/pit-wall/releases/download/v1/foo"
        ));
    }
}
