package com.inzinjeri.rs_projekat;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import java.time.Clock;
import java.time.ZoneId;

@SpringBootApplication
@EnableScheduling
public class RsProjekatApplication {

	@Bean
	public Clock clock() {
		return Clock.system(ZoneId.of("Europe/Belgrade"));
	}

	@Bean
	@ConditionalOnProperty(name = "spring.jpa.hibernate.ddl-auto", havingValue = "update")
	ApplicationRunner prosiriRadnuKopiju(JdbcTemplate jdbc) {
		return args -> jdbc.execute((ConnectionCallback<Void>) connection -> {
			var metadata = connection.getMetaData();
			if (!"MySQL".equals(metadata.getDatabaseProductName())) return null;
			try (var kolone = metadata.getColumns(connection.getCatalog(), null, "radna_kopija", "arhiva")) {
				if (!kolone.next() || kolone.getInt("COLUMN_SIZE") >= 16_777_215) return null;
			}
			try (var upit = connection.createStatement()) {
				upit.executeUpdate("ALTER TABLE radna_kopija MODIFY arhiva MEDIUMBLOB NOT NULL");
			}
			return null;
		});
	}

	public static void main(String[] args) {
		SpringApplication.run(RsProjekatApplication.class, args);
	}

}
