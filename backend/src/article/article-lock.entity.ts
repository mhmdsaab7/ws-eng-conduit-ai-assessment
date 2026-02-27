import { Entity, ManyToOne, PrimaryKey, Property } from '@mikro-orm/core';
import { Article } from './article.entity';
import { User } from '../user/user.entity';

@Entity({ tableName: 'article_lock' })
export class ArticleLock {
  @PrimaryKey({ type: 'number' })
  id!: number;

  // Ensure a single active lock per article via DB uniqueness in migration (unique index on article_id)
  @ManyToOne(() => Article, { fieldName: 'article_id', unique: true })
  article!: Article;

  @ManyToOne(() => User, { fieldName: 'locked_by_id' })
  lockedBy!: User;

  @Property({ type: 'date', fieldName: 'created_at' })
  createdAt: Date = new Date();

  // Updated by heartbeat and on lock acquisition
  @Property({ type: 'date', fieldName: 'last_seen_at' })
  lastSeenAt: Date = new Date();
}
