# Start executors in T3 Code

Launch the recorded provider, model and effort per the [T3 Code session
reference]({{target_dir}}/oner/session/t3-code.md), including on retries.

T3 Code switches no provider or model the user did not ask for, so a stage whose executor
failed waits for the user's pick per **When an executor fails** in the skill. A retry on the
same provider is not a switch.
