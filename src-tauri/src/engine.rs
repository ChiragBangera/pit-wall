use serde::Deserialize;
use std::{
    fs,
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, OnceLock},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager};

#[derive(Deserialize)]
struct Endpoint {
    port: u16,
    token: String,
}

pub struct Engine {
    child: Mutex<Option<Child>>,
    endpoint: Arc<OnceLock<Result<Endpoint, String>>>,
    http: reqwest::Client,
}

fn executable() -> std::io::Result<PathBuf> {
    let name = if cfg!(windows) {
        "pit-wall-engine.exe"
    } else {
        "pit-wall-engine"
    };
    Ok(std::env::current_exe()?.with_file_name(name))
}

impl Engine {
    pub fn start(app: &AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let root = app.path().app_data_dir()?;
        let data = root.join("data");
        fs::create_dir_all(&data)?;
        let log = fs::File::create(root.join("engine.log"))?;
        let mut cmd = Command::new(executable()?);
        cmd.arg("--serve")
            .current_dir(&root)
            .env("F1_DATA_DIR", data)
            .env("PYTHONUTF8", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd.spawn()?;
        let stdout = child.stdout.take().unwrap();
        let endpoint = Arc::new(OnceLock::new());
        let ready = Arc::clone(&endpoint);
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            let result = reader
                .read_line(&mut line)
                .ok()
                .and_then(|_| serde_json::from_str::<Endpoint>(&line).ok())
                .ok_or_else(|| {
                    "The engine could not start. See engine.log in the Pit Wall data folder."
                        .to_owned()
                });
            let _ = ready.set(result);
            let _ = std::io::copy(&mut reader, &mut std::io::sink());
        });
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(90))
            .build()?;
        Ok(Self {
            child: Mutex::new(Some(child)),
            endpoint,
            http,
        })
    }

    pub fn stop(&self) {
        let Some(mut child) = self.child.lock().unwrap().take() else {
            return;
        };
        drop(child.stdin.take());
        for _ in 0..120 {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn allowed(path: &str, post: bool) -> bool {
    path.starts_with(if post { "/api/archive/" } else { "/api/" })
        && !path.contains("..")
        && !path.contains(['\\', '#', '\r', '\n'])
}

#[tauri::command]
pub async fn api_request(
    engine: tauri::State<'_, Engine>,
    path: String,
    post: bool,
) -> Result<tauri::ipc::Response, (u16, String)> {
    if !allowed(&path, post) {
        return Err((400, "Invalid local request".into()));
    }
    let unavailable = || {
        (
            503,
            "The local engine is unavailable. Reopen Pit Wall to restart it.".into(),
        )
    };
    let wait = async {
        loop {
            if let Some(endpoint) = engine.endpoint.get() {
                return endpoint;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    let endpoint = tokio::time::timeout(Duration::from_secs(90), wait)
        .await
        .map_err(|_| unavailable())?
        .as_ref()
        .map_err(|e| (503, e.clone()))?;
    let method = if post {
        reqwest::Method::POST
    } else {
        reqwest::Method::GET
    };
    let url = format!("http://127.0.0.1:{}{}", endpoint.port, path);
    let r = engine
        .http
        .request(method, url)
        .header("x-pit-wall", &endpoint.token)
        .send()
        .await
        .map_err(|_| unavailable())?;
    let status = r.status();
    let bytes = r.bytes().await.map_err(|_| unavailable())?;
    if !status.is_success() {
        return Err((
            status.as_u16(),
            String::from_utf8_lossy(&bytes).into_owned(),
        ));
    }
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricts_requests_to_local_api() {
        assert!(allowed("/api/duel/2026/1?laps=Q%3AVER%3A10", false));
        assert!(allowed("/api/archive/2026/1/Q", true));
        for path in [
            "https://example.org",
            "/api/../index.html",
            "//example.org/api/",
            "/api/\\evil",
        ] {
            assert!(!allowed(path, false));
        }
        assert!(!allowed("/api/season/2027", true));
    }
}
