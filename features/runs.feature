@wip
Feature: Every model output is kept as a version
  Each transcription and summary is saved as a run file under
  runs/{id}/{step}/, with the metadata needed to explain how it was produced
  (model, settings, prompt, input, trigger, Worker version). The app only
  uses the latest one; earlier versions and failed attempts are kept.

  Background:
    Given I am signed in

  Scenario: Processing a voicemail records one run per step, with its metadata
    When I upload the "plumber_urgent" voicemail
    Then within 180 seconds the voicemail's status is "done"
    And the voicemail has 1 "transcribe" run
    And the voicemail has 1 "summarize" run
    And the latest "transcribe" run used the model "@cf/openai/whisper-large-v3-turbo"
    And the latest "transcribe" run was triggered by "upload"
    And the latest "summarize" run was triggered by "upload"
    And the latest "summarize" run's input is the latest "transcribe" run
    And the latest "summarize" run records its prompt, settings and Worker version
    And the transcript is the latest "transcribe" run's output
    And the summary is the latest "summarize" run's output

  Scenario: Retrying the summary keeps the earlier version
    Given the "plumber_urgent" voicemail has been processed
    When I retry it from the "summarize" stage
    Then within 180 seconds the voicemail has 2 "summarize" runs
    And within 180 seconds the voicemail's status is "done"
    And the voicemail has 1 "transcribe" run
    And the latest "summarize" run was triggered by "retry"
    And the summary is the latest "summarize" run's output

  Scenario: Retrying the transcription keeps the earlier transcript
    Given the "plumber_urgent" voicemail has been processed
    When I retry it from the "transcribe" stage
    Then within 180 seconds the voicemail has 2 "summarize" runs
    And the voicemail has 2 "transcribe" runs
    And the latest "summarize" run's input is the latest "transcribe" run

  Scenario: Failed attempts are recorded with their error
    When I upload the "plumber_urgent" voicemail, forcing the "summarize" stage to fail
    Then within 180 seconds the voicemail's status is "failed"
    And the voicemail has 1 "transcribe" run
    And the voicemail has 0 "summarize" runs
    And it has failed "summarize" attempts whose error mentions "summarize"

  Scenario: Deleting a voicemail deletes all of its runs
    Given the "plumber_urgent" voicemail has been processed
    When I delete the voicemail
    Then the voicemail has no run files at all
