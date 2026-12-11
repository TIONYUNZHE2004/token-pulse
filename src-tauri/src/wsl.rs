use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone)]
pub struct WslHomeDir {
    pub distro: String,
    pub username: String,
    pub path: PathBuf,
}

/// Discovers home directories inside *currently running* WSL2 distributions.
/// Never queries stopped distros so we avoid cold-booting idle WSL VMs.
pub async fn discover_running_wsl_homes() -> Vec<WslHomeDir> {
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }

    #[cfg(target_os = "windows")]
    {
        let distros = list_running_wsl_distros().await;
        let mut homes = Vec::new();
        for distro in distros {
            let home_root = PathBuf::from(format!(r"\\wsl.localhost\{}\home", distro));
            if let Ok(mut entries) = tokio::fs::read_dir(&home_root).await {
                while let Ok(Some(entry)) = entries.next_entry().await {
                    let path = entry.path();
                    if path.is_dir() {
                        if let Some(name) = entry.file_name().to_str() {
                            if !name.starts_with('.') {
                                homes.push(WslHomeDir {
                                    distro: distro.clone(),
                                    username: name.to_string(),
                                    path,
                                });
                            }
                        }
                    }
                }
            }
        }
        homes
    }
}

#[cfg(target_os = "windows")]
async fn list_running_wsl_distros() -> Vec<String> {
    let mut cmd = Command::new("wsl.exe");
    cmd.env("WSL_UTF8", "1")
        .args(["--list", "--running", "--quiet"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .creation_flags(CREATE_NO_WINDOW);

    let output = match tokio::time::timeout(Duration::from_secs(4), cmd.output()).await {
        Ok(Ok(out)) if out.status.success() => out,
        _ => return Vec::new(),
    };

    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(|l| l.trim().trim_matches('\0').to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

/// Executes a command silently inside a running WSL2 distro without flashing a console window.
#[allow(dead_code)]
pub async fn run_wsl_exec(distro: &str, args: &[&str], timeout_secs: u64) -> Result<String, String> {
    run_wsl_exec_as_user(distro, None, args, timeout_secs).await
}

/// Executes a command silently inside a running WSL2 distro, optionally targeting a specific Linux user.
pub async fn run_wsl_exec_as_user(
    distro: &str,
    username: Option<&str>,
    args: &[&str],
    timeout_secs: u64,
) -> Result<String, String> {
    let mut cmd = Command::new("wsl.exe");
    cmd.env("WSL_UTF8", "1").arg("-d").arg(distro);
    if let Some(user) = username {
        cmd.arg("-u").arg(user);
    }
    // kill_on_drop: a timeout drops the future, which must also end the child process.
    cmd.arg("--exec")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = tokio::time::timeout(Duration::from_secs(timeout_secs), cmd.output())
        .await
        .map_err(|_| "wsl.exe timed out".to_string())?
        .map_err(|e| format!("Failed to launch wsl.exe: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("wsl.exe exited with {}", output.status)
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Executes a native local binary silently (no console window flash on Windows).
pub async fn run_local_silent(program: &str, args: &[&str], stdin_payload: Option<&str>, timeout_secs: u64) -> Result<String, String> {
    use tokio::io::AsyncWriteExt;

    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(if stdin_payload.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn {program}: {e}"))?;

    if let Some(payload) = stdin_payload {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(payload.as_bytes()).await;
            let _ = stdin.shutdown().await;
        }
    }

    let output = tokio::time::timeout(Duration::from_secs(timeout_secs), child.wait_with_output())
        .await
        .map_err(|_| format!("{program} timed out"))?
        .map_err(|e| format!("Failed awaiting {program}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("{program} exited with {}", output.status)
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}
