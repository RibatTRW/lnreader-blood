import { Tokenizer } from 'parse5';

// parse5 takes its page one character at a time, which a novel page of several million characters cannot afford
// without a compiler: one recorded page took 20 seconds. Here a run of characters that all mean the same to the
// tokenizer is taken at once. A run holds none of the characters its state looks for, and neither carriage
// returns nor surrogates, which move the position in other ways. The rest goes through parse5's own code, in the same order.
const WORD = /[^\t\n\f\r <&\0\ud800-\udfff]+/y;
const RAW_WORD = /[^\t\n\f\r <\0\ud800-\udfff]+/y;
const SPACE = /[\t\n\f ]+/y;
const SENTENCE = /[^\r<&\0\ud800-\udfff]+/y;
const DOUBLE = /[^"&\0\r\ud800-\udfff]+/y;
const SINGLE = /[^'&\0\r\ud800-\udfff]+/y;
// parse5's own numbers: Tokenizer states, TokenType and InsertionMode.
const [DATA, RCDATA, SCRIPT_DATA, DOUBLE_QUOTED, SINGLE_QUOTED] = [
  0, 1, 3, 35, 36,
];
const [CHARACTER, WHITESPACE_CHARACTER] = [0, 2];
const IN_BODY = 6;

function runAt(html, at, pattern) {
  pattern.lastIndex = at;
  const found = pattern.exec(html);
  return found === null ? '' : found[0];
}

/** Whether a run was taken; false leaves the next character to parse5. */
function takeRun(tokenizer) {
  const { state, preprocessor } = tokenizer;
  if (
    state > SCRIPT_DATA &&
    state !== DOUBLE_QUOTED &&
    state !== SINGLE_QUOTED
  ) {
    return false;
  }
  // Lines are counted only for these two, so a line feed is a plain character without them, except after a carriage
  // return, where it is dropped.
  if (
    preprocessor.skipNextNewLine ||
    preprocessor.handler.onParseError !== null
  ) {
    return false;
  }
  if (tokenizer.options.sourceCodeLocationInfo) return false;
  const { html, pos } = preprocessor;
  if (state > SCRIPT_DATA) {
    const run = runAt(html, pos + 1, state === DOUBLE_QUOTED ? DOUBLE : SINGLE);
    if (run === '') return false;
    preprocessor.pos += run.length;
    tokenizer.currentAttr.value += run;
    return true;
  }
  const { currentCharacterToken: open, handler: parser } = tokenizer;
  if (
    state === DATA &&
    open?.type === CHARACTER &&
    parser.insertionMode === IN_BODY &&
    !parser.currentNotInHTML
  ) {
    // In the body, words and the spaces after them join the same text, so they need no tokens of their own.
    const run = runAt(html, pos + 1, SENTENCE);
    preprocessor.pos += run.length;
    open.chars += run;
    return run !== '';
  }
  let type = CHARACTER;
  let run = runAt(
    html,
    pos + 1,
    state === DATA || state === RCDATA ? WORD : RAW_WORD,
  );
  if (run === '') {
    type = WHITESPACE_CHARACTER;
    run = runAt(html, pos + 1, SPACE);
    if (run === '') return false;
  }
  // Adding to a token may first send off the last one and drop the read part of the page, which starts the page anew
  // at the position of the run's first character.
  preprocessor.pos += 1;
  tokenizer._appendCharToCurrentCharacterToken(type, run);
  preprocessor.pos += run.length - 1;
  return true;
}

Tokenizer.prototype._runParsingLoop = function () {
  if (this.inLoop) return;
  this.inLoop = true;
  while (this.active && !this.paused) {
    if (takeRun(this)) continue;
    this.consumedAfterSnapshot = 0;
    const cp = this._consume();
    if (!this._ensureHibernation()) this._callState(cp);
  }
  this.inLoop = false;
};
