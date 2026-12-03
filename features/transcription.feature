Feature: Transcribing recordings
  When a recording lands in R2 at audio/{id}.wav, an R2 event notification
  puts a message on the vm-audio queue. The transcriber runs Whisper
  (large-v3-turbo, English, voice activity detection on), saves a transcribe
  run under runs/{id}/transcribe/ and hands over to the summarizer.

  Background:
    Given I am signed in

  Scenario: An uploaded voicemail is transcribed
    When I upload the "plumber_urgent" voicemail
    Then within 120 seconds the voicemail has a transcript
    And the transcript mentions "Acme Plumbing"
    And the transcript mentions "basement"
    And the voicemail's status is no longer "uploaded"

  Scenario: A different voice and accent is transcribed too
    When I upload the "orientation_friday" voicemail
    Then within 120 seconds the voicemail has a transcript
    And the transcript mentions "volunteer orientation"

  Scenario: Unknown voicemails have no transcript
    When I fetch the transcript of a voicemail that does not exist
    Then the response status is 404
