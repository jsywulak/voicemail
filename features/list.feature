Feature: Reviewing voicemails on the list page
  The list shows every voicemail, urgent ones first and then newest first,
  including failed ones, so nothing silently disappears.

  Background:
    Given I am signed in

  Scenario: Newer voicemails are listed above older ones
    Given 4 seconds of silence has been processed
    And another 4 seconds of silence has been processed
    Then the second voicemail is listed above the first

  @llm
  Scenario: Urgent voicemails are listed above newer, non-urgent ones
    Given the "plumber_urgent" voicemail has been processed
    And another 4 seconds of silence has been processed
    Then the first voicemail is listed above the second

  @browser
  Scenario: A processed voicemail shows its details
    Given the "plumber_urgent" voicemail has been processed
    When I open the list page
    Then I see the voicemail's summary
    And I see its caller and callback number as the API reports them
    And it shows the status "done"

  @browser @llm
  Scenario: A caller's name and number are shown, with a tap-to-call link
    Given the "plumber_urgent" voicemail has been processed
    When I open the list page
    Then I see a tap-to-call link for its callback number
    And I see its caller name

  @browser
  Scenario: A voicemail without the phone's announcement shows its call time as unknown
    Given 4 seconds of silence has been processed
    When I open the list page
    Then it shows "Call time unknown"
    And it shows when it was recorded

  @browser
  Scenario: Tapping a voicemail shows its transcript and plays the recording
    Given the "plumber_urgent" voicemail has been processed
    When I open the list page
    And I press play on the voicemail
    Then the recording plays
    And I see the transcript containing "basement"

  @browser
  Scenario: A failed voicemail shows its error and can be retried from the page
    Given the "plumber_urgent" voicemail has failed at the "transcribe" stage
    When I open the list page
    Then it shows the status "failed"
    And I see the error mentioning "transcribe"
    When I press Retry on the voicemail
    Then within 120 seconds the page shows the status "done"

  @browser
  Scenario: A voicemail can be deleted from the page
    Given 4 seconds of silence has been processed
    When I open the list page
    And I delete the voicemail from the page, confirming the prompt
    Then the voicemail is no longer on the page
    And the voicemail is not in the list

  @browser
  Scenario: Signing out
    When I open the list page
    And I press "Sign out"
    Then I am on the login page
