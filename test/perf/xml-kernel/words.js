// What discovery.js asks of an XML file: the words of its two content tests
// (group 0 the music words, any case; group 1 the names declared), and the
// elements game-audio-xml.js reads.
export const WORDS = [
  ...["music", "jukebox", "soundtrack", "piano"].map((word) => ({ word, group: 0, anyCase: true })),
  ...["WwiseState", "WwiseSwitch", "WwiseRtpc"].map((word) => ({ word, group: 1, anyCase: false })),
];
export const TAGS = ["ATLTrigger", "WwiseEvent", "WwiseFile", "WwiseState", "WwiseSwitch", "WwiseValue", "WwiseRtpc"];
