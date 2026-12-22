// The check-in time to show after a status is set by hand. `knownTime` is the
// time from the scan, the saved report or the keyboard. Without one the time
// stays blank: this used to be filled with a random, plausible-looking time,
// which then went into the official report.
export const timeForStatus = (status, knownTime) =>
  ((status === 'present' || status === 'late') && knownTime) || '-';
