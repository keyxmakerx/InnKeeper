-- From which kind of browser something was changed, in words of our own, such as
-- "Firefox on Windows". NULL if it does not say, and for what an admin did.
ALTER TABLE notices ADD COLUMN browser TEXT;
