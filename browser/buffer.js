import { Buffer } from "buffer";
import { quickLatin1 } from "./latin1.js";

// The web player's Buffer: the buffer package's, which the build puts in
// place of Node's wherever the extractor's code asks for one, with its one
// slow path the index leans on made quick.
quickLatin1(Buffer);

export { Buffer };
