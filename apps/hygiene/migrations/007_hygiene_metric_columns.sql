DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_name = 'runs' AND column_name = 'quality_findings'
	) THEN
		IF EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_name = 'runs' AND column_name = 'hygiene_findings'
		) THEN
			UPDATE runs SET hygiene_findings = COALESCE(hygiene_findings, quality_findings);
			ALTER TABLE runs DROP COLUMN quality_findings;
		ELSE
			ALTER TABLE runs RENAME COLUMN quality_findings TO hygiene_findings;
		END IF;
	END IF;

	IF EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_name = 'runs' AND column_name = 'quality_policy_branch'
	) THEN
		IF EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_name = 'runs' AND column_name = 'hygiene_policy_branch'
		) THEN
			UPDATE runs SET hygiene_policy_branch = COALESCE(hygiene_policy_branch, quality_policy_branch);
			ALTER TABLE runs DROP COLUMN quality_policy_branch;
		ELSE
			ALTER TABLE runs RENAME COLUMN quality_policy_branch TO hygiene_policy_branch;
		END IF;
	END IF;
END
$$;
