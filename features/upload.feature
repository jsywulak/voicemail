@wip
Feature: Uploading and storing recordings
  The recorder page uploads a WAV. The Worker stores it in R2 at
  audio/{id}.wav and creates a D1 row, so it shows up in the list.

  Background:
    Given I am signed in

  Scenario: Uploading a recording creates a voicemail
    When I upload a 3-second recording
    Then the response status is 201
    And the response contains the new voicemail's id
    And the voicemail is in the list
    And it is listed with a duration of about 3 seconds
    And it is listed with a creation time within the last minute

  Scenario: The recording can be played back exactly as uploaded
    When I upload a 2-second recording
    And I fetch its audio
    Then the response status is 200
    And I receive exactly the WAV I uploaded

  Scenario: The audio player can seek (HTTP range requests)
    When I upload a 2-second recording
    And I fetch bytes 100 to 1099 of its audio
    Then the response status is 206
    And I receive bytes 100 to 1099 of the WAV I uploaded

  Scenario: Files that are not WAV recordings are rejected
    When I upload a file that is not a WAV recording
    Then the response status is 400

  Scenario: Recordings over 30 MB are rejected
    When I upload a recording larger than 30 MB
    Then the response status is 413

  Scenario: Unknown voicemails have no audio
    When I fetch the audio of a voicemail that does not exist
    Then the response status is 404

  Scenario: Malformed ids are rejected
    When I fetch audio using an id that is not a valid id
    Then the response status is 404

  Scenario: Deleting a voicemail removes it and its audio
    When I upload a 2-second recording
    And I delete the voicemail
    Then the response status is 204
    And the voicemail is not in the list
    When I fetch its audio
    Then the response status is 404
