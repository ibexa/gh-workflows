#!/usr/bin/env bats

setup() {
    export BRANCH=6.0 EVENT=workflow_dispatch ACTOR=developer SEND_SUCCESS=false
    export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/output"
    awk '
        /              run: \|/ { script = 1; next }
        script && /^$/ { exit }
        script { sub(/^                  /, ""); print }
    ' "$BATS_TEST_DIRNAME/../.github/workflows/notify-slack-ci.yml" > "$BATS_TEST_TMPDIR/decision.bash"
}

@test "alerts only on actionable failure conclusions" {
    for CONCLUSION in failure timed_out startup_failure; do
        export CONCLUSION
        run bash "$BATS_TEST_TMPDIR/decision.bash"
        [ "$status" -eq 0 ]
        [ "$(tail -1 "$GITHUB_OUTPUT")" = notify=true ]
    done
}

@test "non-actionable conclusions stay silent even with successes enabled" {
    export SEND_SUCCESS=true
    for CONCLUSION in cancelled skipped neutral stale action_required; do
        export CONCLUSION
        run bash "$BATS_TEST_TMPDIR/decision.bash"
        [ "$status" -eq 0 ]
        [ "$(tail -1 "$GITHUB_OUTPUT")" = notify=false ]
    done
}

@test "successes require a caller-level opt-in" {
    export CONCLUSION=success
    for SEND_SUCCESS in false true auto; do
        export SEND_SUCCESS
        run bash "$BATS_TEST_TMPDIR/decision.bash"
        [ "$status" -eq 0 ]
        expected=true
        [ "$SEND_SUCCESS" != false ] || expected=false
        [ "$(tail -1 "$GITHUB_OUTPUT")" = "notify=$expected" ]
    done
    export SEND_SUCCESS=auto ACTOR='automation[bot]'
    run bash "$BATS_TEST_TMPDIR/decision.bash"
    [ "$status" -eq 0 ]
    [ "$(tail -1 "$GITHUB_OUTPUT")" = notify=false ]

    export ACTOR=developer EVENT=schedule
    run bash "$BATS_TEST_TMPDIR/decision.bash"
    [ "$status" -eq 0 ]
    [ "$(tail -1 "$GITHUB_OUTPUT")" = notify=false ]
}

@test "feature branches stay silent for both failures and opted-in successes" {
    export BRANCH=feature/pilot SEND_SUCCESS=true
    for CONCLUSION in failure success; do
        export CONCLUSION
        run bash "$BATS_TEST_TMPDIR/decision.bash"
        [ "$status" -eq 0 ]
        [ "$(tail -1 "$GITHUB_OUTPUT")" = notify=false ]
    done
}
