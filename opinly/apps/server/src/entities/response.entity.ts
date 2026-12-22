import { Column, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import type { SurveyResponse } from "@opinly/shared";
import { SurveyEntity } from "./survey.entity";

@Entity("responses")
export class SurveyResponseEntity {
  @PrimaryGeneratedColumn("increment")
  id: number;

  @Index()
  @Column({ type: "integer" })
  surveyId: number;

  @ManyToOne(() => SurveyEntity, { onDelete: "CASCADE" })
  survey: SurveyEntity;

  @Column({ type: "simple-json" })
  answers: SurveyResponse["answers"];

  @Column({ type: "simple-json" })
  meta: SurveyResponse["meta"];

  @Index()
  @Column({ type: "datetime" })
  submittedAt: Date;

  @Column({ type: "integer", nullable: true })
  durationMs: number | null;
}

export function toResponseJson(r: SurveyResponseEntity): SurveyResponse {
  return {
    id: r.id,
    surveyId: r.surveyId,
    answers: r.answers,
    meta: r.meta,
    submittedAt: r.submittedAt.toISOString(),
    durationMs: r.durationMs,
  };
}
