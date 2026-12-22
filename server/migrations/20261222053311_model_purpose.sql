-- What a model is for. Only 'chat' models write replies.
ALTER TABLE service_models ADD COLUMN purpose TEXT NOT NULL DEFAULT 'chat'
    CHECK (purpose IN ('chat', 'decisions', 'pictures'));
