@llm
Feature: Extracting the right details from a voicemail
  Model-dependent checks of each summary field. Tagged @llm: failures here
  mean the prompt or normalizer needs tuning, so they don't block a release.

  Background:
    Given I am signed in

  Scenario: Name with company, number with extension, tomorrow at 3 PM, urgent
    Given the "plumber_urgent" voicemail has been processed
    Then the caller name includes "Dana Whitfield"
    And the caller name includes "Acme Plumbing"
    And the callback number is "555-123-4567 x204"
    And the date is tomorrow
    And the time is "15:00"
    And it is marked urgent
    And the summary is under 20 words
    And the summary doesn't mention "Dana"

  Scenario: A weekday name and a morning time, not urgent
    Given the "orientation_friday" voicemail has been processed
    Then the caller name includes "Priya"
    And the callback number is "617-555-0199"
    And the date is the coming Friday
    And the time is "10:30"
    And it is not marked urgent
    And the summary is under 20 words
    And the summary doesn't mention "Priya"

  Scenario: No name, number, date or time given: nothing is invented
    Given the "package_no_details" voicemail has been processed
    Then the caller is empty
    And the callback is empty
    And the date is empty
    And the time is empty
    And the call time is empty
    And it is not marked urgent
    And the summary is under 20 words

  Scenario: A number that trails off is not completed
    Given the "partial_number" voicemail has been processed
    Then the caller name includes "Marcus"
    And the callback is empty
    And the date is empty
    And it is not marked urgent

  Scenario: The phone system's announcement gives the call time, not the caller's date
    Given the "preamble_yesterday" voicemail has been processed
    Then the call time is yesterday at "22:59"
    And the caller name includes "Sam"
    And the callback number is "413-555-0172"
    And the date is the coming Friday
    And the time is "14:00"
    And it is not marked urgent
