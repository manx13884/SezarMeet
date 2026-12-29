//! OS Keyring wrapper (`libsecret` on Linux, Credential Manager on Windows).
//! Never persists session tokens or private identity keys as plaintext JSON on disk.

pub const SERVICE_NAME: &str = "SezarMeet";
