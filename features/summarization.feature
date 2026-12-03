Feature: Summarizing transcripts
  The transcriber sends the summarizer a message on the vm-transcripts queue.
  It saves a summarize run under runs/{id}/summarize/ and fills in the D1 row,
  which moves to "done".

  Background:
    Given I am signed in

  Scenario: A transcribed voicemail is summarized
    When I upload the "plumber_urgent" voicemail
    Then within 180 seconds the voicemail's status is "done"
    And the summary fields have the right types
    And its summary file matches the list entry
