@llm
Feature: Extracting the right details from a voicemail
  Model-dependent checks of each summary field. Tagged @llm: failures here
  mean the prompt or normalizer needs tuning, so they don't block a release.

  Background:
    Given I am signed in

  Scenario: Name with company, number with extension, urgent
    Given the "plumber_urgent" voicemail has been processed
    Then the caller name includes "Dana Whitfield"
    And the caller name includes "Acme Plumbing"
    And the callback number is "555-123-4567 x204"
    And it is marked urgent
    And the summary is between 3 and 60 words
    And the summary mentions "leak"
    And the summary doesn't mention "Dana"

  Scenario: Name and number, not urgent
    Given the "orientation_friday" voicemail has been processed
    Then the caller name includes "Priya"
    And the callback number is "617-555-0199"
    And it is not marked urgent
    And the summary is between 3 and 60 words
    And the summary mentions "orientation"
    And the summary doesn't mention "Priya"

  Scenario: No name, number or call time given: nothing is invented
    Given the "package_no_details" voicemail has been processed
    Then the caller is empty
    And the callback is empty
    And the call time is empty
    And it is not marked urgent
    And the summary is between 3 and 60 words

  Scenario: A number that trails off is not completed
    Given the "partial_number" voicemail has been processed
    Then the caller name includes "Marcus"
    And the callback is empty
    And it is not marked urgent

  Scenario: An announcement at the start gives the call time
    Given the "preamble_yesterday" voicemail has been processed
    Then the call time is yesterday at "22:59"
    And the caller name includes "Sam"
    And the callback number is "413-555-0172"
    And it is not marked urgent

  Scenario: An announcement at the end gives the call time, not a time the caller mentions
    Given the "preamble_end" voicemail has been processed
    Then the call time is today at "07:45"
    And the caller name includes "Rosa"
    And the callback number is "508-555-0143"
