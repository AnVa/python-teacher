// Where the code the model writes will run, so that it writes code that can run there.
export const RUN_ENVIRONMENT_NOTE =
  process.env.PYTHON_ALLOW_NETWORK === "true"
    ? "The code runs without any files of the student's: create the data in the code itself."
    : "The code runs without internet access and without any files of the student's: create the data in the code itself, never " +
      "download datasets (seaborn load_dataset, fetch_openml, download=True) or request external addresses. For a topic about " +
      "the network, start a server on localhost inside the same program, or show the external call as an illustration that is not run.";
