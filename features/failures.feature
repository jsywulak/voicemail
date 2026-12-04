Feature: Failures are visible and recoverable
  If a stage keeps failing, the message goes to the dead-letter queue after
  3 retries and the voicemail is marked "failed" with the error, so nothing
  silently disappears. A failed voicemail can be retried from either stage.

  Failures are forced with the X-Test-Fail-Stage upload header (it only ever
  affects that one upload). Forced failures retry after 1 second instead of
  the normal 30/60/90, so these scenarios take seconds rather than minutes.

  Background:
    Given I am signed in

  Scenario: A recording that can't be transcribed ends up failed, with the reason
    When I upload the "plumber_urgent" voicemail, forcing the "transcribe" stage to fail
    Then within 120 seconds the voicemail's status is "failed"
    And its error mentions "transcribe"

  Scenario: A transcript that can't be summarized ends up failed, but keeps its transcript
    When I upload the "plumber_urgent" voicemail, forcing the "summarize" stage to fail
    Then within 180 seconds the voicemail's status is "failed"
    And its error mentions "summarize"
    And the voicemail has a transcript

  Scenario: Retrying a failed transcription runs the whole pipeline again
    Given the "plumber_urgent" voicemail has failed at the "transcribe" stage
    When I retry it from the "transcribe" stage
    Then the response status is 202
    And within 180 seconds the voicemail's status is "done"
    And the voicemail has 1 "transcribe" run
    And the voicemail has 1 "summarize" run

  Scenario: Retrying a failed summary reuses the existing transcript
    Given the "plumber_urgent" voicemail has failed at the "summarize" stage
    When I retry it from the "summarize" stage
    Then the response status is 202
    And within 180 seconds the voicemail's status is "done"

  Scenario: Retrying a voicemail that doesn't exist
    When I retry a voicemail that does not exist from the "transcribe" stage
    Then the response status is 404

  Scenario: Retrying from a stage that doesn't exist
    When I upload a 2-second recording
    And I retry it from the "reticulate" stage
    Then the response status is 400

  Scenario: Silence is summarized as "no message", not failed or invented
    When I upload 4 seconds of silence
    Then within 180 seconds the voicemail's status is "done"
    And the summary is "No message (no speech detected)"
    And the caller is empty
    And the callback is empty
