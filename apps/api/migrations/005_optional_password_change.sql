-- Password changes are optional UX. Existing accounts that were marked
-- must-change should not be blocked or redirected after this upgrade.
UPDATE users SET must_change_password = false WHERE must_change_password = true;
