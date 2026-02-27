import { Migration } from '@mikro-orm/migrations';

export class AddCoauthorsAndLocks extends Migration {
  async up(): Promise<void> {
    // Pivot: article_to_coauthor
    this.addSql(
      'create table `article_to_coauthor` (`article_id` int unsigned not null, `user_id` int unsigned not null) default character set utf8mb4 engine = InnoDB;',
    );
    this.addSql('alter table `article_to_coauthor` add index `article_to_coauthor_article_id_index`(`article_id`);');
    this.addSql('alter table `article_to_coauthor` add index `article_to_coauthor_user_id_index`(`user_id`);');
    this.addSql(
      'alter table `article_to_coauthor` add primary key `article_to_coauthor_pkey`(`article_id`, `user_id`);',
    );

    this.addSql(
      'alter table `article_to_coauthor` add constraint `article_to_coauthor_article_id_foreign` foreign key (`article_id`) references `article` (`id`) on update cascade on delete cascade;',
    );
    this.addSql(
      'alter table `article_to_coauthor` add constraint `article_to_coauthor_user_id_foreign` foreign key (`user_id`) references `user` (`id`) on update cascade on delete cascade;',
    );

    // Table: article_lock
    this.addSql(
      'create table `article_lock` (`id` int unsigned not null auto_increment primary key, `article_id` int unsigned not null, `locked_by_id` int unsigned not null, `created_at` datetime not null, `last_seen_at` datetime not null) default character set utf8mb4 engine = InnoDB;',
    );
    this.addSql('alter table `article_lock` add unique `article_lock_article_id_unique`(`article_id`);');
    this.addSql('alter table `article_lock` add index `article_lock_locked_by_id_index`(`locked_by_id`);');
    this.addSql('alter table `article_lock` add index `article_lock_last_seen_at_index`(`last_seen_at`);');

    this.addSql(
      'alter table `article_lock` add constraint `article_lock_article_id_foreign` foreign key (`article_id`) references `article` (`id`) on update cascade on delete cascade;',
    );
    this.addSql(
      'alter table `article_lock` add constraint `article_lock_locked_by_id_foreign` foreign key (`locked_by_id`) references `user` (`id`) on update cascade on delete cascade;',
    );
  }

  async down(): Promise<void> {
    this.addSql('alter table `article_lock` drop foreign key `article_lock_article_id_foreign`;');
    this.addSql('alter table `article_lock` drop foreign key `article_lock_locked_by_id_foreign`;');
    this.addSql('drop table if exists `article_lock`;');

    this.addSql('alter table `article_to_coauthor` drop foreign key `article_to_coauthor_article_id_foreign`;');
    this.addSql('alter table `article_to_coauthor` drop foreign key `article_to_coauthor_user_id_foreign`;');
    this.addSql('drop table if exists `article_to_coauthor`;');
  }
}
