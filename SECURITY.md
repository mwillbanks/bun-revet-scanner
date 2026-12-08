# Security policy

Report vulnerabilities privately through GitHub's **Report a vulnerability** action. If the action
is not available, contact the maintainer privately before sharing reproduction details. Do not attach
API tokens, private package names, or production logs. The latest published release receives fixes.

The scanner checks eligible public npm dependencies only. It does not certify that an install is
safe. The default fail-open policy can allow an install when provider coverage is incomplete.
Use fail-closed when your environment requires coverage. Plugins run as trusted local code and are
not sandboxed. Telemetry is disabled by default.
