-- The conversation log was storing the raw protocol envelope, not the reply.
--
-- routes/chat.ts inserted the provider's response verbatim, so an assistant row read
-- {"text":"hi","emotions":[{"name":"HAPPY","sec":5}],"widget":null,...} instead of "hi".
-- Every future summary and fact-extraction pass would have paid tokens to read stage
-- directions that were already carried out at display time, and the noise degrades the
-- extraction itself.
--
-- Backfill what is already there. `pg_input_is_valid` (PG16+) is what makes this safe:
-- a reply that was never JSON — the plain-text degradation path for weaker models — must
-- be left exactly as it is rather than throwing on the cast.

UPDATE messages
   SET content = COALESCE(content::jsonb ->> 'text', content)
 WHERE role = 'assistant'
   AND pg_input_is_valid(content, 'jsonb')
   AND jsonb_typeof(content::jsonb) = 'object'
   AND content::jsonb ? 'text';

-- An emotion-only turn carries {"text":null} and backfills to an empty string. It records
-- nothing a summary could use, and the write path no longer creates such rows.
DELETE FROM messages WHERE role = 'assistant' AND content = '';
