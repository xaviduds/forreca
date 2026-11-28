use std::env;
use std::fs;
use std::io;
use std::path::Path;
use std::process::Command;

fn npm(frontend: &Path, args: &[&str]) -> io::Result<()> {
    let program = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let status = Command::new(program)
        .current_dir(frontend)
        .args(args)
        .status()?;
    if !status.success() {
        return Err(io::Error::other(format!(
            "npm {} failed ({status})",
            args.join(" ")
        )));
    }
    Ok(())
}

fn main() -> io::Result<()> {
    if !env::args().skip(1).eq(["dev"]) {
        return Err(io::Error::other("Usage: cargo xtask dev"));
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let frontend = root.join("frontend");
    npm(
        &frontend,
        &["ci", "--include=dev", "--no-audit", "--no-fund"],
    )?;
    npm(&frontend, &["run", "build"])?;

    let dist = frontend.join("dist");
    let public = root.join("public");
    // Keep the last playable release until the entire new build has succeeded.
    let backup = root
        .join("target")
        .join(format!("previous-site-{}", std::process::id()));
    let had_release = public.exists();
    if had_release {
        fs::create_dir_all(backup.parent().unwrap())?;
        fs::rename(&public, &backup)?;
    }
    if let Err(err) = fs::rename(dist, &public) {
        if had_release {
            fs::rename(&backup, &public)?;
        }
        return Err(err);
    }
    if had_release {
        fs::remove_dir_all(backup)?;
    }
    println!("Static release ready in {}", public.display());
    Ok(())
}
