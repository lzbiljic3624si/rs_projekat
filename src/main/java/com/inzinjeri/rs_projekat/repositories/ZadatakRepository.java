package com.inzinjeri.rs_projekat.repositories;

import com.inzinjeri.rs_projekat.model.Zadatak;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface ZadatakRepository extends JpaRepository<Zadatak, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select z from Zadatak z where z.id = :id")
    Optional<Zadatak> findByIdZaIzmenu(@Param("id") Long id);

    boolean existsByRepoPutanja(String repoPutanja);

    @Query("SELECT z FROM Zadatak z WHERE z.naziv = :naziv")
    Optional<Zadatak> pronadjiPoNazivu(@Param("naziv") String naziv);


    @Query("SELECT z FROM Zadatak z WHERE z.grupa.id = :grupaId")
    Optional<Zadatak> pronadjiPoGrupi(@Param("grupaId") Long grupaId);

    @Query("""
            select z from Zadatak z join z.grupa g join g.termin t
            where t.predmet.id = :predmetId and t.rok.id = :rokId
              and (:grupaId is null or g.id = :grupaId)
              and (:terminId is null or t.id = :terminId)
            order by t.datum, t.vremePocetak, g.naziv, z.id
            """)
    List<Zadatak> zaPregled(@Param("predmetId") Long predmetId, @Param("rokId") Long rokId,
                           @Param("grupaId") Long grupaId, @Param("terminId") Long terminId);

    boolean existsByGrupa_Id(Long grupaId);
    boolean existsByGrupa_Termin_Rok_IdAndGithubCommitIsNotNull(Long rokId);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select z from Zadatak z where lower(z.githubRepo) = lower(:repo) "
            + "and lower(z.githubFolder) = lower(:folder) and z.id <> :izuzetiId")
    List<Zadatak> pronadjiFolderZaIzmenu(@Param("repo") String repo, @Param("folder") String folder,
                                      @Param("izuzetiId") Long izuzetiId);
}
