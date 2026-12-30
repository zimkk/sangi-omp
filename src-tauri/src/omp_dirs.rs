//! Where omp keeps its files. It has settings of its own that move them, and what we list, edit
//! and delete has to be in the same place. See `packages/utils/src/dirs.ts` of omp.

use crate::user_env;
use std::path::{Path, PathBuf};

struct Settings<'a> {
    home: PathBuf,
    /// The value of an environment variable, when it is set.
    var: Box<dyn Fn(&str) -> Option<PathBuf> + 'a>,
    /// Whether the system is one on which omp follows the XDG folders.
    xdg: bool,
}

impl<'a> Settings<'a> {
    fn current() -> Option<Self> {
        Self::of(|name| user_env::get(name).map(PathBuf::from))
    }

    fn of(var: impl Fn(&str) -> Option<PathBuf> + 'a) -> Option<Self> {
        Some(Self { home: dirs::home_dir()?, var: Box::new(var), xdg: cfg!(unix) })
    }

    fn profile(&self, asked: Option<&str>) -> Option<String> {
        let own = |name: &str| (self.var)(name).map(|p| p.to_string_lossy().to_string());
        asked
            .map(str::to_string)
            .filter(|p| !p.trim().is_empty())
            .or_else(|| own("OMP_PROFILE"))
            .or_else(|| own("PI_PROFILE"))
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty() && p != "default")
    }

    /// The folder of the settings, and whether it is the one omp uses unless told otherwise.
    fn agent(&self, profile: Option<&str>) -> (PathBuf, bool) {
        let root = self.home.join((self.var)("PI_CONFIG_DIR").unwrap_or_else(|| ".omp".into()));
        if let Some(profile) = self.profile(profile) {
            return (root.join("profiles").join(profile).join("agent"), true);
        }
        let usual = root.join("agent");
        match (self.var)("PI_CODING_AGENT_DIR") {
            Some(own) if own != usual => (own, false),
            _ => (usual, true),
        }
    }

    /// Where a kind of data is, which omp moves only once the folder for it exists.
    fn moved(&self, profile: Option<&str>, xdg_var: &str) -> PathBuf {
        let (agent, usual) = self.agent(profile);
        if !self.xdg || !usual {
            return agent;
        }
        let Some(base) = (self.var)(xdg_var) else { return agent };
        let mut dir = base.join("omp");
        if let Some(profile) = self.profile(profile) {
            dir = dir.join("profiles").join(profile);
        }
        if dir.exists() { dir } else { agent }
    }
}

/// Settings, skills and models.yml.
pub fn agent(profile: Option<&str>) -> Option<PathBuf> {
    Some(Settings::current()?.agent(profile).0)
}

/// The same for an engine that gets variables of its own.
pub fn agent_with(profile: Option<&str>, var: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    Some(Settings::of(|name| var(name).map(PathBuf::from))?.agent(profile).0)
}

/// Holds the folder `memories`.
pub fn state(profile: Option<&str>) -> Option<PathBuf> {
    Some(Settings::current()?.moved(profile, "XDG_STATE_HOME"))
}

pub fn sessions() -> Option<PathBuf> {
    let settings = Settings::current()?;
    let sessions = settings.moved(None, "XDG_DATA_HOME").join("sessions");
    let old = settings.home.join(Path::new(".pi")).join("agent").join("sessions");
    Some(if !sessions.exists() && old.exists() { old } else { sessions })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(home: &Path, vars: &[(&str, &Path)]) -> Settings<'static> {
        let vars: Vec<(String, PathBuf)> =
            vars.iter().map(|(name, value)| (name.to_string(), value.to_path_buf())).collect();
        Settings {
            home: home.to_path_buf(),
            var: Box::new(move |name| vars.iter().find(|(n, _)| n == name).map(|(_, v)| v.clone())),
            xdg: true,
        }
    }

    #[test]
    fn follows_the_folders_of_omp() {
        let home = std::env::temp_dir().join(format!("sangi-dirs-{}", std::process::id()));
        let (data, own) = (home.join("data"), home.join("own"));
        std::fs::create_dir_all(data.join("omp")).unwrap();
        let usual = home.join(".omp").join("agent");

        let plain = with(&home, &[]);
        assert_eq!(plain.agent(None).0, usual);
        assert_eq!(plain.moved(None, "XDG_DATA_HOME"), usual);
        let work = home.join(".omp").join("profiles").join("work").join("agent");
        assert_eq!(plain.agent(Some(" work ")).0, work);
        assert_eq!(plain.agent(Some("default")).0, usual);

        // Its own folder counts for everything but a profile
        let custom = with(&home, &[("PI_CODING_AGENT_DIR", &own), ("XDG_DATA_HOME", &data)]);
        assert_eq!(custom.agent(None).0, own);
        assert_eq!(custom.moved(None, "XDG_DATA_HOME"), own);
        assert_eq!(custom.agent(Some("work")).0, work);

        // Only once the folder is there
        let xdg = with(&home, &[("XDG_DATA_HOME", &data), ("XDG_STATE_HOME", &own)]);
        assert_eq!(xdg.moved(None, "XDG_DATA_HOME"), data.join("omp"));
        assert_eq!(xdg.moved(None, "XDG_STATE_HOME"), usual);
        assert_eq!(xdg.moved(Some("work"), "XDG_DATA_HOME"), work);

        let named = with(&home, &[("PI_CONFIG_DIR", Path::new(".mine")), ("OMP_PROFILE", Path::new("work"))]);
        assert_eq!(named.agent(None).0, home.join(".mine").join("profiles").join("work").join("agent"));
        let _ = std::fs::remove_dir_all(home);
    }
}
