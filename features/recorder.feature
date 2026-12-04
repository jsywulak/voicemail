@browser
Feature: Recording a voicemail on the phone
  The recorder page captures the microphone with the phone's audio processing
  turned off, builds a 16 kHz mono 16-bit WAV in the browser, and uploads it.
  In these scenarios Chrome's fake microphone plays a test voicemail.

  Background:
    Given I am signed in

  Scenario: Recording and uploading a voicemail
    Given the microphone is playing the "plumber_urgent" voicemail
    When I open the recorder page
    And I record for 18 seconds
    Then I can preview the recording
    When I press "Upload"
    Then the page says the voicemail was uploaded
    And the stored recording is a 16 kHz mono 16-bit WAV of about 18 seconds
    And within 180 seconds the voicemail's status is "done"
    And within 5 seconds the voicemail has a transcript
    And the transcript mentions "basement"

  Scenario: Discarding a recording uploads nothing
    Given the microphone is playing the "package_no_details" voicemail
    When I open the recorder page
    And I record for 2 seconds
    And I press "Discard"
    Then nothing was uploaded
    And the page is ready to record again

  Scenario: A failed upload can be retried without re-recording
    Given the microphone is playing the "package_no_details" voicemail
    And the network will drop the first upload
    When I open the recorder page
    And I record for 3 seconds
    And I press "Upload"
    Then the page says the upload failed
    When I press "Try again"
    Then the page says the voicemail was uploaded
