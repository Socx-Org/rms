// Embedded in every JWT at sign time (claim `pwv`) and compared for exact
// equality against the user's current value, rather than comparing JWT
// `iat` (whole-second resolution) against `passwordChangedAt` (millisecond
// resolution) -- that comparison misclassifies a token minted in the same
// wall-clock second as a password reset. A reset always produces a new
// value here, so any token signed before it stops matching, regardless of
// how close in time the two events were.
export function passwordVersion(user) {
  return user.passwordChangedAt ? user.passwordChangedAt.getTime() : 0;
}
