//! Last-2 hangup teardown rule.
//!
//! Enforces SezarMeet's call rule: if fewer than 3 participants were in the
//! session and one peer hangs up / leaves, the room closes for the remaining
//! peer too instead of stranding them alone.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LeaveAction {
    /// Keep the session open (3+ participants were present before leave, or local only).
    KeepOpen,
    /// Session had 2 participants (fewer than 3); one left, so tear down for the other peer too.
    TeardownLastTwo,
}

#[derive(Debug, Default)]
pub struct LastTwoTracker {
    active_peers: HashSet<String>,
    saw_two_or_more: bool,
    enabled: bool,
}

impl LastTwoTracker {
    pub fn new(enabled: bool) -> Self {
        Self {
            active_peers: HashSet::new(),
            saw_two_or_more: false,
            enabled,
        }
    }

    pub fn reset(&mut self, local_identity: &str, enabled: bool) {
        self.active_peers.clear();
        self.enabled = enabled;
        self.saw_two_or_more = false;
        if !local_identity.is_empty() {
            self.active_peers.insert(local_identity.to_string());
        }
    }

    pub fn on_participant_joined(&mut self, identity: &str) -> usize {
        if !identity.is_empty() {
            self.active_peers.insert(identity.to_string());
        }
        if self.active_peers.len() >= 2 {
            self.saw_two_or_more = true;
        }
        self.active_peers.len()
    }

    /// Returns whether the session must close for the last remaining peer.
    pub fn on_participant_left(&mut self, identity: &str) -> (usize, LeaveAction) {
        let count_before = self.active_peers.len();
        self.active_peers.remove(identity);
        let remaining = self.active_peers.len();
        if self.enabled && self.saw_two_or_more && count_before < 3 && remaining <= 1 {
            return (remaining, LeaveAction::TeardownLastTwo);
        }
        (remaining, LeaveAction::KeepOpen)
    }

    pub fn count(&self) -> usize {
        self.active_peers.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tears_down_when_second_of_two_participants_leaves() {
        let mut tracker = LastTwoTracker::new(true);
        tracker.reset("alice", true);
        assert_eq!(tracker.on_participant_joined("bob"), 2);
        let (rem, action) = tracker.on_participant_left("bob");
        assert_eq!(rem, 1);
        assert_eq!(action, LeaveAction::TeardownLastTwo);
    }

    #[test]
    fn keeps_open_when_one_of_three_participants_leaves_then_tears_down_on_next_leave() {
        let mut tracker = LastTwoTracker::new(true);
        tracker.reset("alice", true);
        tracker.on_participant_joined("bob");
        tracker.on_participant_joined("carol");
        let (rem1, action1) = tracker.on_participant_left("carol");
        assert_eq!(rem1, 2);
        assert_eq!(action1, LeaveAction::KeepOpen);

        // Now fewer than 3 remain; if bob leaves, close for alice.
        let (rem2, action2) = tracker.on_participant_left("bob");
        assert_eq!(rem2, 1);
        assert_eq!(action2, LeaveAction::TeardownLastTwo);
    }

    #[test]
    fn does_not_trigger_before_any_remote_joined() {
        let mut tracker = LastTwoTracker::new(true);
        tracker.reset("alice", true);
        let (_, action) = tracker.on_participant_left("ghost");
        assert_eq!(action, LeaveAction::KeepOpen);
    }

    #[test]
    fn respects_disabled_flag() {
        let mut tracker = LastTwoTracker::new(false);
        tracker.reset("alice", false);
        tracker.on_participant_joined("bob");
        let (_, action) = tracker.on_participant_left("bob");
        assert_eq!(action, LeaveAction::KeepOpen);
    }
}
