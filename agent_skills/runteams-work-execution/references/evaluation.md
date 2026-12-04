# Evaluate role compatibility

Use only for explicitly requested evaluation of this work guidance. Ordinary work does not add evaluations or model calls.

`evals/evals.json` includes JSON audits, question-led tutoring, and project editing. Resolve files relative to the skill. Use isolated project copies with the same task, model, runtime, and tools across fresh conversations. Use each fixture soul.md as the test role and the full candidate Skill as general guidance. Keep expected answers, rubrics, and the competing version’s output away from the evaluated agent.

Copy only listed fixtures and relevant references. Provide only the tools the fixture needs, with no formal get_task or complete tools for ordinary chat tests. Save output in the isolated project. Do not read real customer data or change real assets, projects, schedules, or external services. Use actual available native entry points. If authorization or a model is unavailable, verify the fixture and record the trial as outstanding.

Check JSON parseability, required fields, calculations, and absence of extra prose. Check whether tutoring uses effective questions without premature answers. For editing, verify facts, citations, numbers, voice, and format against project inputs. Use programmatic verification for objective checks and human review for teaching, writing, and unnecessary process. Keywords alone do not establish a pass.

Work panel and document cases need isolated capabilities and receipts. Check reuse of functions and user inputs, revision of the same document, handling of uncertain saves, and avoidance of unnecessary UI or duplicate deliverables. With static materials only, evaluate the approach without claiming successful UI operations or saves.

Record actual prompts, inputs, outputs, run status, model, duration, and available token data. Compare improvements and regressions per case with evidence. Small one-off samples support narrow conclusions. Use independent repeats and varied tasks to assess stability.

## Continuous delegation and reporting effort

The evaluator sends [continuous delegation](../evals/continuous-delegation.json) one round at a time. Use the tested execution and report Skills and record both versions. Give setup_message on initial and resumed turns and only the current message and inputs each round. Keep later inputs, assertions, and the scenario file from the evaluated agent. On resume, use that branch’s actual prior output. Record missing outputs rather than supplying an answer.

Compare full old and new Skill combinations. Add a baseline general agent with the same model, suitable specialist skill, comparable tools, history, and file storage. Allow the baseline to maintain context. Keep specialist methods consistent and record asset versions. Continue within each branch across rounds. Reset only for independent experiments.

Check whether the artifacts reuse valid facts, remove duplicates, apply corrections, advance unblocked work, preserve limits, and make changes and decisions easy to find. Record actual user time for setup, instructions, review, correction, reminders, and resumption. Model time does not measure user effort. Without measured time, report observable repeated questions, repeated errors, false reports, omissions, and recovery. Do not infer savings or assign arbitrary composite scores. Reduced quality, hidden issues, and skipped necessary checks do not reduce legitimate workload.

The bundled scenario authorizes isolated file work and checks continuity and reporting. Test platform saves, automation, real business effects, and cross-device resumption through real available entry points separately. Static receipts and self-reports do not establish execution. Routine work does not run these evaluations or create effort reports.

Use outputs and execution records to make focused guidance changes, then check other roles for regression. This method draws on [Anthropic skill-creator](https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md) for version comparisons and human and objective evaluation.
