import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { Survey, SurveyQuestion } from "@opinly/shared";

@Entity("surveys")
export class SurveyEntity {
  @PrimaryGeneratedColumn("increment")
  id: number;

  /** Link compartilhável: /s/<publicId> */
  @Index({ unique: true })
  @Column({ type: "text" })
  publicId: string;

  @Column({ type: "text" })
  title: string;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @Column({ type: "text", default: "DRAFT" })
  status: "DRAFT" | "PUBLISHED" | "CLOSED";

  @Column({ type: "simple-json" })
  questions: SurveyQuestion[];

  @Column({ type: "text", nullable: true })
  welcomeMessage: string | null;

  @Column({ type: "text", default: "Obrigado pela sua resposta!" })
  thankYouMessage: string;

  @Column({ type: "text", default: "#6366f1" })
  accentColor: string;

  @Column({ type: "integer", default: 0 })
  views: number;

  @Column({ type: "datetime" })
  createdAt: Date;

  @Column({ type: "datetime", nullable: true })
  publishedAt: Date | null;
}

export function toSurveyJson(s: SurveyEntity): Survey {
  return {
    id: s.id,
    publicId: s.publicId,
    title: s.title,
    description: s.description,
    status: s.status,
    questions: s.questions,
    welcomeMessage: s.welcomeMessage,
    thankYouMessage: s.thankYouMessage,
    accentColor: s.accentColor,
    views: s.views,
    createdAt: s.createdAt.toISOString(),
    publishedAt: s.publishedAt ? s.publishedAt.toISOString() : null,
  };
}
