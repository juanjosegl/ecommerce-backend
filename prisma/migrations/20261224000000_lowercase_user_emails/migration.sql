-- The API now stores and compares emails in lowercase. Normalise the existing rows,
-- skipping any mailbox that already has more than one account (those need a manual merge).
UPDATE "users" AS u
SET "email" = lower(trim(u."email"))
WHERE u."email" <> lower(trim(u."email"))
  AND NOT EXISTS (
    SELECT 1 FROM "users" AS other
    WHERE other."id" <> u."id"
      AND lower(trim(other."email")) = lower(trim(u."email"))
  );
