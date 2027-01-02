# What to expect

What InnKeeper 0.1.0 cannot do, or not well, and what nobody has tried yet. What the
person who runs the server can and cannot see is in the
[first part of the plan](architecture.md#1-the-rule-everything-else-follows).

## What the AI makes of a story

- **It depends on the model.** With the smallest models that run at home, characters
  begin to sound alike after about 40 messages, and "Let them talk" goes round in
  circles when nothing happens. An event, a nudge or a message of your own helps. Large
  models have not been tried over a long story.
- **A reply reads at most 16,000 tokens** of your story unless you set another number.
  When you ask about something from long ago, an AI that can read much gets up to 8,000
  more, for that reply only.
  "How much characters keep in mind" in the story's settings makes it 24,000 or 10,000.
  Until that is full, the whole chat goes along word for word, once for each character
  who answers.
  More lets the AI see more at once, and costs more with every reply, most of all at a
  service without a discount for what repeats. Memory and the search for old messages
  bring back what no longer fits.
- **Some things work in English only:** finding old messages that say the same in other
  words, and noticing that somebody gave a thing away. In other languages old messages
  are found by their words, and the thing can stay with both people in the Ledger until
  you take it off.
- **Lore does not always keep up with the story.** In our made-up trials about three of
  four changes were found, and with most AIs InnKeeper only suggests them. Look at your
  lore now and then.
- **A secret can slip through** when it is told in quite other words than before, or can
  be guessed from something else that happened.
- **Limits are a strong instruction, not a guarantee.** No program can promise what an
  AI writes.
- **A character who is changed while a story runs** can still be called what they were,
  because the old messages say it. If you change them on the story's page, or with Keeper
  while the story is open, the AI is reminded of it for the next 30 messages. If you change
  the original in your collection, it is not.
- **Small models often miss that somebody comes or goes.** In our made-up trials one saw
  three of nine, and moved nobody for nothing. You can always bring in or send away
  somebody by hand. Whoever comes or leaves with a reply has heard all of it.
- **Going back to a reply with which somebody left** puts them into the scene again if the
  page was reloaded since.
- **Reading aloud has no feelings to act with** in the voices that come with InnKeeper,
  and they do not speak every language. Pauses come from how the text is written.

## Playing

- **Nothing happens while the app is closed.** Only an open browser can read your story,
  so a reply stops when you close the page.
- **Two devices in one story at the same time** can end in a question about which of the
  two to keep.
- **Searching all stories takes a while,** because your browser opens each of them. A
  hundred stories of a thousand messages took about 20 seconds on a computer.
- **After you delete a persona,** its limits stay in the stories that used it and cannot
  be changed there. Play another persona for others.
- **A chat from SillyTavern** does not say who was there, so everybody in it counts as
  having heard everything.

## Playing with others

- Up to six people, and the characters answer only while the host is there.
- **What is covered is for suspense.** It lies on everybody's device, and a tap opens it.
  The device also holds the hidden places where another player's persona has been. Your
  own map leaves them out until your persona is told of them.
- Whoever leaves keeps what they have read.
- Memories stay with the host, and secret wishes have no effect there.

## Not tried yet

- A real phone, Safari, Firefox, and passkeys on real devices. Everything was tried in
  Chromium, on a computer and in windows of a phone's size.
- Most AI services. Real answers have come from Gemini and from small models at home.
  All others were built by what they write about themselves, and tried with a stand-in.
  That goes for every picture service too.
- The scene director on a real graphics chip.
- Many people on one server for a long time.

If something goes wrong for you, please
[say so](https://github.com/keyxmakerx/innkeeper/issues), without anything private in it:
everybody can read what stands there. If you found a way to read what somebody else wrote,
or to get into an account, write only that you found one, and not how.
