export class CreateArticleDto {
  readonly title: string;
  readonly description: string;
  readonly body: string;
  readonly tagList: string[];
  // Optional co-author fields (BASIC: emails; ADVANCED: user IDs)
  readonly coAuthorIds?: number[];
  readonly coAuthorEmails?: string[];
}
