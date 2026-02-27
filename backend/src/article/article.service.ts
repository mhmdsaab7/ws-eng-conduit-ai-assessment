import { EntityManager, QueryOrder, wrap } from '@mikro-orm/core';
import { EntityRepository } from '@mikro-orm/mysql';
import { InjectRepository } from '@mikro-orm/nestjs';
import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';

import { User } from '../user/user.entity';
import { Article } from './article.entity';
import { IArticleRO, IArticlesRO, ICommentsRO } from './article.interface';
import { Comment } from './comment.entity';
import { ArticleLock } from './article-lock.entity';
import { CreateArticleDto, CreateCommentDto, UpdateArticleDto } from './dto';

@Injectable()
export class ArticleService {
  constructor(
    private readonly em: EntityManager,
    @InjectRepository(Article)
    private readonly articleRepository: EntityRepository<Article>,
    @InjectRepository(Comment)
    private readonly commentRepository: EntityRepository<Comment>,
    @InjectRepository(User)
    private readonly userRepository: EntityRepository<User>,
    @InjectRepository(ArticleLock)
    private readonly lockRepository: EntityRepository<ArticleLock>,
  ) {}

  async findAll(userId: number, query: Record<string, string>): Promise<IArticlesRO> {
    const user = userId
      ? await this.userRepository.findOne(userId, { populate: ['followers', 'favorites'] })
      : undefined;
    const qb = this.articleRepository.createQueryBuilder('a').select('a.*').leftJoin('a.author', 'u');

    if ('tag' in query) {
      qb.andWhere({ tagList: new RegExp(query.tag) });
    }

    if ('author' in query) {
      const author = await this.userRepository.findOne({ username: query.author });

      if (!author) {
        return { articles: [], articlesCount: 0 };
      }

      qb.andWhere({ author: author.id });
    }

    if ('favorited' in query) {
      const author = await this.userRepository.findOne({ username: query.favorited }, { populate: ['favorites'] });

      if (!author) {
        return { articles: [], articlesCount: 0 };
      }

      const ids = author.favorites.$.getIdentifiers();
      qb.andWhere({ author: ids });
    }

    qb.orderBy({ createdAt: QueryOrder.DESC });
    const res = await qb.clone().count('id', true).execute('get');
    const articlesCount = res.count;

    if ('limit' in query) {
      qb.limit(+query.limit);
    }

    if ('offset' in query) {
      qb.offset(+query.offset);
    }

    const ids = (await qb.getResult()).map((a) => a.id);
    const articles = await this.articleRepository.find({ id: { $in: ids } }, { populate: ['author'] });
    return { articles: articles.map((a) => a.toJSON(user!)), articlesCount };
  }

  async findFeed(userId: number, query: Record<string, string>): Promise<IArticlesRO> {
    const user = userId
      ? await this.userRepository.findOne(userId, { populate: ['followers', 'favorites'] })
      : undefined;
    const res = await this.articleRepository.findAndCount(
      { author: { followers: userId } },
      {
        populate: ['author'],
        orderBy: { createdAt: QueryOrder.DESC },
        limit: +query.limit,
        offset: +query.offset,
      },
    );

    console.log('findFeed', { articles: res[0], articlesCount: res[1] });
    return { articles: res[0].map((a) => a.toJSON(user!)), articlesCount: res[1] };
  }

  async findOne(userId: number, where: Partial<Article>): Promise<IArticleRO> {
    const user = userId
      ? await this.userRepository.findOneOrFail(userId, { populate: ['followers', 'favorites'] })
      : undefined;
    const article = await this.articleRepository.findOne(where, { populate: ['author'] });
    return { article: article && article.toJSON(user) } as IArticleRO;
  }

  async addComment(userId: number, slug: string, dto: CreateCommentDto) {
    const article = await this.articleRepository.findOneOrFail({ slug }, { populate: ['author'] });
    const author = await this.userRepository.findOneOrFail(userId);
    const comment = new Comment(author, article, dto.body);
    await this.em.persistAndFlush(comment);

    return { comment, article: article.toJSON(author) };
  }

  async deleteComment(userId: number, slug: string, id: number): Promise<IArticleRO> {
    const article = await this.articleRepository.findOneOrFail({ slug }, { populate: ['author'] });
    const user = await this.userRepository.findOneOrFail(userId);
    const comment = this.commentRepository.getReference(id);

    if (article.comments.contains(comment)) {
      article.comments.remove(comment);
      await this.em.removeAndFlush(comment);
    }

    return { article: article.toJSON(user) };
  }

  async favorite(id: number, slug: string): Promise<IArticleRO> {
    const article = await this.articleRepository.findOneOrFail({ slug }, { populate: ['author'] });
    const user = await this.userRepository.findOneOrFail(id, { populate: ['favorites', 'followers'] });

    if (!user.favorites.contains(article)) {
      user.favorites.add(article);
      article.favoritesCount++;
    }

    await this.em.flush();
    return { article: article.toJSON(user) };
  }

  async unFavorite(id: number, slug: string): Promise<IArticleRO> {
    const article = await this.articleRepository.findOneOrFail({ slug }, { populate: ['author'] });
    const user = await this.userRepository.findOneOrFail(id, { populate: ['followers', 'favorites'] });

    if (user.favorites.contains(article)) {
      user.favorites.remove(article);
      article.favoritesCount--;
    }

    await this.em.flush();
    return { article: article.toJSON(user) };
  }

  async findComments(slug: string): Promise<ICommentsRO> {
    const article = await this.articleRepository.findOne({ slug }, { populate: ['comments'] });
    return { comments: article!.comments.getItems() };
  }

  async create(userId: number, dto: CreateArticleDto) {
    const user = await this.userRepository.findOneOrFail(
      { id: userId },
      { populate: ['followers', 'favorites', 'articles'] },
    );

    const article = new Article(user, dto.title, dto.description, dto.body);
    article.tagList.push(...(dto.tagList || []));
    user.articles.add(article);

    // Resolve co-authors (ids preferred over emails)
    const coAuthors = await this.resolveCoAuthors(dto, user.id);
    if (coAuthors.length) {
      for (const u of coAuthors) {
        article.coAuthors.add(u);
      }
    }

    await this.em.flush();
    return { article: article.toJSON(user) };
  }

  async update(userId: number, slug: string, articleData: UpdateArticleDto): Promise<IArticleRO> {
    const user = await this.userRepository.findOneOrFail(
      { id: userId },
      { populate: ['followers', 'favorites', 'articles'] },
    );
    const article = await this.articleRepository.findOneOrFail(
      { slug },
      { populate: ['author', 'coAuthors'] },
    );

    // Lock check: if another user holds an active lock, reject
    const existingLock = await this.lockRepository.findOne({ article: article.id }, { populate: ['lockedBy'] });
    if (existingLock && this.isLockActive(existingLock) && existingLock.lockedBy.id !== user.id) {
      throw new HttpException('Article is locked by another user', 423);
    }

    // Authorization: only author or co-author may edit
    const isAuthor = article.author.id === user.id;
    const isCoAuthor = article.coAuthors.isInitialized() ? article.coAuthors.contains(user) : false;
    if (!isAuthor && !isCoAuthor) {
      throw new ForbiddenException('You are not allowed to edit this article');
    }

    // Assign primitive fields
    const { coAuthorIds, coAuthorEmails, ...rest } = articleData || {};
    wrap(article).assign(rest);

    // Recompute co-authors if provided
    if ((coAuthorIds && coAuthorIds.length) || (coAuthorEmails && coAuthorEmails.length)) {
      const resolved = await this.resolveCoAuthors({ coAuthorIds, coAuthorEmails } as CreateArticleDto, article.author.id);
      article.coAuthors.removeAll();
      if (resolved.length) {
        for (const u of resolved) {
          article.coAuthors.add(u);
        }
      }
    }

    await this.em.flush();
    return { article: article.toJSON(user) };
  }

  private async resolveCoAuthors(
    dto: { coAuthorIds?: number[]; coAuthorEmails?: string[] },
    authorId: number,
  ): Promise<User[]> {
    // Prefer IDs if provided
    let users: User[] = [];
    if (dto.coAuthorIds && dto.coAuthorIds.length) {
      const uniqueIds = Array.from(new Set(dto.coAuthorIds)).filter((id) => id !== authorId);
      if (uniqueIds.length) {
        users = await this.userRepository.find({ id: { $in: uniqueIds } });
      }
    } else if (dto.coAuthorEmails && dto.coAuthorEmails.length) {
      const emails = Array.from(
        new Set(
          dto.coAuthorEmails
            .map((e) => (e || '').trim())
            .filter((e) => !!e),
        ),
      );
      if (emails.length) {
        users = await this.userRepository.find({ email: { $in: emails } });
        users = users.filter((u) => u.id !== authorId);
      }
    }
    // Deduplicate by id
    const byId = new Map<number, User>();
    for (const u of users) byId.set(u.id, u);
    return Array.from(byId.values());
  }

  private isLockActive(lock: ArticleLock): boolean {
    const now = Date.now();
    return now - new Date(lock.lastSeenAt).getTime() < 5 * 60 * 1000; // 5 minutes
  }

  async lock(userId: number, slug: string) {
    const article = await this.articleRepository.findOneOrFail({ slug }, { populate: ['author'] });
    let lock = await this.lockRepository.findOne({ article: article.id }, { populate: ['lockedBy'] });
    const now = new Date();

    if (!lock) {
      const user = await this.userRepository.findOneOrFail(userId);
      lock = this.lockRepository.create({ article, lockedBy: user, createdAt: now, lastSeenAt: now });
      await this.em.persistAndFlush(lock);
      return { ok: true };
    }

    if (lock.lockedBy.id === userId || !this.isLockActive(lock)) {
      if (lock.lockedBy.id !== userId) {
        const user = await this.userRepository.findOneOrFail(userId);
        lock.lockedBy = user;
        lock.createdAt = now;
      }
      lock.lastSeenAt = now;
      await this.em.flush();
      return { ok: true };
    }

    throw new HttpException('Article is locked by another user', 423);
  }

  async heartbeat(userId: number, slug: string) {
    const article = await this.articleRepository.findOneOrFail({ slug });
    const lock = await this.lockRepository.findOne({ article: article.id }, { populate: ['lockedBy'] });
    if (!lock) {
      throw new HttpException('No active lock', HttpStatus.CONFLICT);
    }
    if (lock.lockedBy.id !== userId) {
      throw new HttpException('Article is locked by another user', 423);
    }
    lock.lastSeenAt = new Date();
    await this.em.flush();
    return { ok: true };
  }

  async unlock(userId: number, slug: string) {
    const article = await this.articleRepository.findOneOrFail({ slug });
    const lock = await this.lockRepository.findOne({ article: article.id }, { populate: ['lockedBy'] });
    if (lock && lock.lockedBy.id === userId) {
      await this.em.removeAndFlush(lock);
      return { ok: true };
    }
    // Idempotent
    return { ok: true };
  }

  async delete(slug: string) {
    return this.articleRepository.nativeDelete({ slug });
  }
}
