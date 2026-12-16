/**
 * Pins & Needles — carry texted decisions from Google Voice to the site.
 *
 * Google Voice will not call a webhook. The one thing it does is email every
 * text it receives to its own Google account, so something has to carry that
 * last hop. This is that something: it runs on the account the Voice number
 * already forwards to, reads the forwards, and posts them to the site.
 *
 * It is free, has no monthly task cap, and — the point — the site never gets
 * a password to this or any other mailbox. It holds one secret, scoped to one
 * endpoint, and this script is the only thing that knows it.
 *
 * ---------------------------------------------------------------------------
 * Setting it up, once:
 *
 *  1. script.google.com -> New project. Paste this in, replacing everything.
 *  2. Project Settings -> Script properties -> Add two:
 *
 *       ENDPOINT   https://pinsandneedlescomedy.com/api/decisions/inbound
 *       SECRET     (the same value as DECISIONS_INBOUND_SECRET in Vercel)
 *
 *     They go here rather than in the code so the secret is not sitting in a
 *     file that gets copied around.
 *  3. Run `checkSetup` once. It asks for permission to read Gmail and to make
 *     web requests, then tells you whether the site answered.
 *  4. Triggers -> Add trigger -> `forwardDecisions`, time-driven, every 5
 *     minutes.
 *
 * Nothing else. It is safe to leave running all week: the site refuses
 * anything outside the submission window, so a text sent on a Tuesday is read
 * and dropped rather than queued up for the next show.
 * ---------------------------------------------------------------------------
 */

/** Only Voice's own forwards. Anything else in the mailbox is left alone. */
const QUERY = 'from:voice-noreply@google.com subject:"text message" -label:{LABEL} newer_than:2d';

/** Conversations with nothing left to send get this label, so the search skips them. */
const LABEL = 'decisions-sent';

/** A cap per run on texts posted, so a backlog cannot turn into one enormous burst. The rest go next run. */
const MAX_PER_RUN = 25;

/** How many waiting conversations one run looks through, at most. */
const MAX_SEARCHED = 500;
const PAGE = 100;

/**
 * Which texts are already sent, kept in a script property (nothing to set up).
 *
 * The label alone cannot say: Gmail keeps every text from one number in one
 * conversation, and a new text brings the whole conversation back into the
 * search, older texts and all. Posting all of them again would put a
 * question the host already archived (or read out last week) back in the
 * pile as a new one. So each text is posted once: the newest send time
 * already handled is kept, and the ids of the texts handled just before it,
 * so one that turns up a little out of order is still sent, and only once.
 */
const SENT = 'SENT';
const OUT_OF_ORDER_MS = 15 * 60 * 1000;

function readSent(props) {
  try {
    const saved = JSON.parse(props.getProperty(SENT) || 'null');
    if (saved && typeof saved.upTo === 'number' && saved.ids && typeof saved.ids === 'object') return saved;
  } catch (e) {
    // A damaged record starts over, as below.
  }
  // The first run: from a little way back, not every text in every waiting conversation.
  return { upTo: Date.now() - OUT_OF_ORDER_MS, ids: {} };
}

function saveSent(props, sent) {
  const keepFrom = sent.upTo - OUT_OF_ORDER_MS;
  const ids = {};
  for (var id in sent.ids) if (sent.ids[id] > keepFrom) ids[id] = sent.ids[id];
  props.setProperty(SENT, JSON.stringify({ upTo: sent.upTo, ids: ids }));
}

/**
 * Skip texts from short codes — the five- and six-digit senders that
 * marketing uses. A number collects those whether you asked for them or not,
 * and one arriving during the show would otherwise be read out on stage.
 *
 * This has to happen here rather than at the site, because every one of these
 * emails is from voice-noreply@google.com whether a person or VistaPrint sent
 * the text. The only thing that tells them apart is the subject, which Voice
 * writes as "New text message from <sender>" — a short code is bare digits,
 * while a person is a full number or a name from your contacts. Both of those
 * still get through.
 *
 * Set to false to take everything.
 */
const SKIP_SHORT_CODES = true;

/**
 * Whether Voice's subject line names a short code rather than a person.
 *
 * Deliberately narrow: three to six digits and nothing else. A real number is
 * longer than that once Voice has written it out, and a contact name is not
 * digits at all.
 */
function isShortCode(subject) {
  const match = /\bfrom\s+(.+?)\s*$/i.exec(subject || '');
  if (!match) return false;
  return /^\d{3,6}$/.test(match[1].trim());
}

function settings() {
  const props = PropertiesService.getScriptProperties();
  const endpoint = props.getProperty('ENDPOINT');
  const secret = props.getProperty('SECRET');
  if (!endpoint || !secret) {
    throw new Error('Set ENDPOINT and SECRET in Project Settings -> Script properties.');
  }
  return { endpoint: endpoint, secret: secret };
}

/**
 * Post one message and say whether it is finished with.
 *
 * A 2xx means the site has made its decision — accepted, or knowingly not
 * (outside the window, not a decision, wrong sender) — and there is nothing
 * to retry. Anything else is the site being unreachable, misconfigured or
 * busy, so the message is left unlabelled and tried again next run.
 */
function post(config, message) {
  const response = UrlFetchApp.fetch(config.endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-inbound-secret': config.secret },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      // The whole message, untouched. The site pulls the plain-text part out
      // of it and strips Google's footer itself, which it does better from
      // the original than from anything this script could pre-chew.
      raw: message.getRawContent(),
      from: message.getFrom(),
      subject: message.getSubject(),
    }),
  });

  const code = response.getResponseCode();
  if (code >= 200 && code < 300) return true;

  console.warn('Site answered ' + code + ': ' + response.getContentText().slice(0, 200));
  return false;
}

/**
 * Every conversation the search finds, page by page. Gmail lists the newest
 * first, so after a backlog the oldest texts sit on the later pages. Reading
 * only the first page would send newer texts ahead of them, and they would
 * then count as already handled and never go.
 */
function waitingConversations() {
  const query = QUERY.replace('{LABEL}', LABEL);
  const found = [];
  while (found.length < MAX_SEARCHED) {
    const page = GmailApp.search(query, found.length, PAGE);
    for (var i = 0; i < page.length; i++) found.push(page[i]);
    if (page.length < PAGE) break;
  }
  if (found.length >= MAX_SEARCHED) console.warn('More than ' + MAX_SEARCHED + ' conversations waiting; the oldest may be skipped.');
  return found;
}

function forwardDecisions() {
  const config = settings();
  const props = PropertiesService.getScriptProperties();
  const sent = readSent(props);
  const label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  const threads = waitingConversations();

  // Every text not sent yet, from every conversation found, oldest first.
  const waiting = [];
  for (var i = 0; i < threads.length; i++) {
    const messages = threads[i].getMessages();
    for (var j = 0; j < messages.length; j++) {
      const at = messages[j].getDate().getTime();
      if (at > sent.upTo - OUT_OF_ORDER_MS && !(messages[j].getId() in sent.ids)) waiting.push(messages[j]);
    }
  }
  waiting.sort(function (a, b) { return a.getDate().getTime() - b.getDate().getTime(); });

  var posted = 0;
  var allDone = true;
  for (var k = 0; k < waiting.length; k++) {
    const message = waiting[k];
    if (SKIP_SHORT_CODES && isShortCode(message.getSubject())) {
      console.log('Skipping a short code: ' + message.getSubject());
    } else if (posted >= MAX_PER_RUN || !post(config, message)) {
      // Stopped here: this text and the ones after it go next run, in order, rather than being lost.
      allDone = false;
      break;
    } else {
      posted++;
    }
    const at = message.getDate().getTime();
    sent.ids[message.getId()] = at;
    if (at > sent.upTo) sent.upTo = at;
  }
  saveSent(props, sent);

  // Out of the next search until a new text comes in. Only when every text got through, so a failure
  // halfway down is retried rather than quietly lost, and read again first: a text that came in while
  // the others were being posted keeps its conversation in the search.
  if (allDone) {
    for (var t = 0; t < threads.length; t++) {
      const now = threads[t].refresh().getMessages();
      var finished = true;
      for (var m = 0; m < now.length; m++) {
        if (now[m].getDate().getTime() > sent.upTo - OUT_OF_ORDER_MS && !(now[m].getId() in sent.ids)) finished = false;
      }
      if (finished) threads[t].addLabel(label);
    }
  }

  console.log('Posted ' + posted + ' text(s) from ' + threads.length + ' conversation(s).');
}

/**
 * Run this by hand after setting the two properties.
 *
 * Posts nothing. It checks that the settings are there, that the mailbox has
 * forwards in it, and that the site answers — a 401 here means the secret does
 * not match the one in Vercel, and a 503 means DECISIONS_INBOUND_SECRET is not
 * set there at all.
 */
function checkSetup() {
  const config = settings();
  const found = GmailApp.search(QUERY.replace('{LABEL}', LABEL), 0, 5).length;

  const response = UrlFetchApp.fetch(config.endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-inbound-secret': config.secret },
    muteHttpExceptions: true,
    payload: JSON.stringify({ text: '' }),
  });

  const code = response.getResponseCode();
  const waiting = GmailApp.search(QUERY.replace('{LABEL}', LABEL), 0, 25);
  var shortCodes = 0;
  for (var i = 0; i < waiting.length; i++) {
    const messages = waiting[i].getMessages();
    for (var j = 0; j < messages.length; j++) {
      if (isShortCode(messages[j].getSubject())) shortCodes++;
    }
  }

  console.log('Unsent forwards waiting: ' + found);
  console.log('Of those sampled, from short codes (marketing, skipped): ' + shortCodes);
  console.log('Site answered: ' + code + ' ' + response.getContentText().slice(0, 200));

  if (code === 401) console.error('SECRET does not match DECISIONS_INBOUND_SECRET in Vercel.');
  else if (code === 503) console.error('DECISIONS_INBOUND_SECRET is not set in Vercel yet.');
  else if (code >= 200 && code < 300) console.log('Working. Add the 5-minute trigger.');
}
