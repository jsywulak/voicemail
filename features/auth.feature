@smoke
Feature: Only the office can use the app
  The app has one shared login. Signing in with the form gives a 30-day
  session cookie. There is no other way in (no Basic auth, no API keys),
  so the form's rate limit protects the password.

  Scenario: A signed-in client can reach the API
    Given I am signed in
    When I GET "/api/health"
    Then the response status is 200
    And the response JSON field "ok" is "true"

  Scenario: Anonymous API requests are refused
    Given I am an anonymous visitor
    When I GET "/api/health"
    Then the response status is 401

  Scenario: Anonymous visitors to a page are sent to the login page
    Given I am an anonymous visitor
    When I GET "/list"
    Then I am redirected to "/login?next=%2Flist"

  Scenario: The login page itself is reachable
    Given I am an anonymous visitor
    When I GET "/login"
    Then the response status is 200

  Scenario: Signing in sets a session cookie that grants access
    Given I am an anonymous visitor
    When I sign in with the correct username and password
    Then I am redirected to "/list"
    And I receive a session cookie
    And the session cookie lets me GET "/api/health"

  Scenario: A wrong password is rejected
    Given I am an anonymous visitor
    When I sign in with the password "definitely-not-it"
    Then I am redirected to "/login?error=invalid&next=%2Flist"
    And I do not receive a session cookie

  Scenario: Basic auth is not a way in
    Given I am an anonymous visitor
    When I send correct credentials as Basic auth to "/api/health"
    Then the response status is 401

  Scenario: A forged session cookie is refused
    Given I am an anonymous visitor
    Then a forged session cookie does not let me GET "/api/health"
