-- Agent Questions and their place among the Statements of a Model (#171, ADR 0039).

CREATE TABLE agent_questions (
    room text NOT NULL,
    model integer NOT NULL,
    number integer NOT NULL,
    -- The agent's ID and its name at that time. No foreign key: the question stays complete when the agent is removed.
    agent text NOT NULL,
    agent_name text NOT NULL,
    text text NOT NULL,
    -- The ID of its Hot Spot, which is in the Model itself, as long as it is there.
    hot_spot text NOT NULL,
    statements_before integer NOT NULL,
    -- A Modeler removed the Hot Spot with the button.
    removed boolean NOT NULL,
    PRIMARY KEY (room, model, number),
    FOREIGN KEY (room, model) REFERENCES models (room, number) ON DELETE CASCADE
);

-- For counting the open ones of an agent.
CREATE INDEX agent_questions_agent_idx ON agent_questions (room, agent);
