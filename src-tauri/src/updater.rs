//! Updates of the app from the app itself (tauri-plugin-updater).
//!
//! The page chooses the version (core/desktop-update.ts: the GitHub releases, stable or also the
//! prereleases as Préférences say) and asks for it by its tag; the `latest.json` of that release
//! (written by desktop.yml) gives the file of this system and its signature. The file is checked
//! against the public key the app was built with before anything is installed:
//!   - macOS: the .app replaced (Thermobox.app.tar.gz);
//!   - Windows: the NSIS installer run in passive mode, which starts the app again;
//!   - Linux: the AppImage replaced, or the .deb / .rpm installed (pkexec asks for the password).
//!
//! Without a public key (a build without the TAURI_SIGNING_* secrets, `npm run desktop`), the
//! plugin is not there: [updater_support] says so and the page only links to the release.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

const REPOSITORY: &str = "IbraxTheKing/Thermobox-Ng-Client";

/// The plugin was registered (a public key in the configuration), and the update found last.
pub struct Updates {
    enabled: bool,
    pending: Mutex<Option<Update>>,
}

impl Updates {
    pub fn new(enabled: bool) -> Self {
        Self { enabled, pending: Mutex::new(None) }
    }
}

/// The configuration has the updater (its public key): the plugin can be registered.
pub fn configured<R: Runtime>(context: &tauri::Context<R>) -> bool {
    context
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

/// How this copy was installed ("app", "nsis", "appimage", "deb", "rpm") when it can update
/// itself; None for a build without updates, or not installed from a bundle (`tauri dev`).
#[tauri::command]
pub fn updater_support<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    if !app.state::<Updates>().enabled {
        return None;
    }
    use tauri::utils::{config::BundleType, platform::bundle_type};
    match bundle_type()? {
        BundleType::App | BundleType::Dmg => Some("app".into()),
        BundleType::Nsis => Some("nsis".into()),
        BundleType::AppImage => Some("appimage".into()),
        BundleType::Deb => Some("deb".into()),
        BundleType::Rpm => Some("rpm".into()),
        _ => None,
    }
}

/// The release [tag] for this system, its signature announced: its version (as the app numbers
/// it), or None when the release has no file for this system.
#[tauri::command]
pub async fn updater_check<R: Runtime>(app: AppHandle<R>, tag: String) -> Result<Option<String>, String> {
    let state = app.state::<Updates>();
    if !state.enabled {
        return Err("updates not available in this build".into());
    }
    if tag.is_empty() || !tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return Err(format!("invalid tag {tag}"));
    }
    let url = format!("https://github.com/{REPOSITORY}/releases/download/{tag}/latest.json");
    let updater = app
        .updater_builder()
        .endpoints(vec![url.parse().map_err(|e| format!("{e}"))?])
        .map_err(|e| e.to_string())?
        // The page chose a newer version (its order of prereleases: nightly < alpha < beta < rc,
        // not the alphabetical one of semver): anything but this one
        .version_comparator(|current, remote| remote.version != current)
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    let version = update.as_ref().map(|u| u.version.clone());
    *state.pending.lock().unwrap() = update;
    Ok(version)
}

/// Progress of the download, for the page.
#[derive(Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum Progress {
    Started { total: Option<u64> },
    Progress { received: usize },
    Installing,
}

/// Downloads the update found by [updater_check], checks its signature, installs it and starts
/// the app again (Windows: the installer does, once it has replaced the app).
#[tauri::command]
pub async fn updater_install<R: Runtime>(app: AppHandle<R>, progress: Channel<Progress>) -> Result<(), String> {
    let update = app.state::<Updates>().pending.lock().unwrap().take().ok_or("no update checked")?;
    let mut started = false;
    let total_progress = progress.clone();
    update
        .download_and_install(
            move |chunk, total| {
                if !started {
                    started = true;
                    let _ = total_progress.send(Progress::Started { total });
                }
                let _ = total_progress.send(Progress::Progress { received: chunk });
            },
            || {
                let _ = progress.send(Progress::Installing);
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}
