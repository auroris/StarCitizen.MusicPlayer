// Music soundbanks are named for their suite: MUS_*, MXGS_* or ENVP/ENVA_Music*.
export const isMusicSuite = (name: string) => /^(MUS_|ENVP_Music|ENVA_Music|MXGS_)/i.test(name);

// A .bnk path where any folder or file name after a "/" is a music suite name.
export const isMusicSuiteBank = (file: string) =>
  /\.bnk$/i.test(file) && file.split("/").slice(1).some(isMusicSuite);
