export default {
  paths: ["features/**/*.feature"],
  import: ["features/support/**/*.ts", "features/steps/**/*.ts"],
  format: ["progress-bar", "summary", "html:reports/cucumber.html"],
  formatOptions: { snippetInterface: "async-await" },
};
