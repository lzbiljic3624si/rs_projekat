package com.inzinjeri.rs_projekat.repositories;

import com.inzinjeri.rs_projekat.model.Rad;
import com.inzinjeri.rs_projekat.model.StatusRada;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.time.LocalDate;
import java.time.LocalTime;

/** Baza radova: pretraga, statusi i zastita upisa pri istovremenoj predaji. */
public interface RadRepository extends JpaRepository<Rad, Long> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from Rad r where r.id = :id")
    Optional<Rad> findByIdZaIzmenu(@Param("id") Long id);

    boolean existsByStudent_Id(Long studentId);
    @Query("select r from Rad r where r.student.email = :emailStudenta")
    List<Rad> getRadByStudentEmail(
            @Param("emailStudenta") String emailStudenta
    );

    @Query("""
            select count(r) > 0 from Rad r join r.zadatak.grupa.termin t
            where r.student.id = :studentId and r.id <> :radId and r.vremePreuzimanja is not null
              and t.datum = :datum and t.vremePocetak <= :vreme and t.vremeKraj > :vreme
            """)
    boolean postojiDrugiRadUToku(@Param("studentId") Long studentId, @Param("radId") Long radId,
                                 @Param("datum") LocalDate datum, @Param("vreme") LocalTime vreme);

    // Da li ovaj student već ima rad za ovaj zadatak?
    boolean existsByStudent_IdAndZadatak_Id(Long studentId, Long zadatakId);
    Optional<Rad> findByStudent_IdAndZadatak_Id(Long studentId, Long zadatakId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from Rad r where r.student.id = :studentId and r.zadatak.id = :zadatakId")
    Optional<Rad> findByStudentIZadatakZaIzmenu(@Param("studentId") Long studentId, @Param("zadatakId") Long zadatakId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from Rad r where lower(r.githubRepo) = lower(:repo) and lower(r.githubFolder) = lower(:folder)")
    List<Rad> pronadjiFolderZaIzmenu(@Param("repo") String repo, @Param("folder") String folder);

    boolean existsByZadatak_Id(Long zadatakId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Rad> findFirstByZadatak_Id(Long zadatakId);

    boolean existsByStudent_IdAndZadatak_Grupa_Id(Long studentId, Long grupaId);

    boolean existsByStudent_IdAndZadatak_Grupa_Termin_Predmet_IdAndZadatak_Grupa_Termin_Rok_Id(
            Long studentId, Long predmetId, Long rokId);

    boolean existsByZadatak_Grupa_Id(Long grupaId);

    List<Rad> findByZadatak_Grupa_Termin_Id(Long terminId);

    @Query("select r.id from Rad r where r.revizijaPredaje is not null and r.repoPutanjaResenja is null order by r.id")
    List<Long> predajeZaObjavu();

    @Query("""
            select r.id from Rad r join r.zadatak.grupa.termin t
            where r.status = :status and r.githubRepo is not null
              and (t.datum < :datum or (t.datum = :datum and t.vremeKraj < :vreme))
            """)
    List<Long> istekliRadovi(@Param("status") StatusRada status, @Param("datum") LocalDate datum,
                            @Param("vreme") LocalTime vreme);

    @Query("select r from Rad r where r.zadatak.grupa.termin.predmet.id = :predmetId and (:status is null or r.status = :status)")
    List<Rad> findByPredmetIdAndStatus(@Param("predmetId") Long predmetId, @Param("status") StatusRada status);

    @Query("""
            select r
            from Rad r
            join r.zadatak z
            join z.grupa g
            join g.termin t
            where t.predmet.id = :predmetId
              and (:status is null or r.status = :status)
              and (:grupaId is null or g.id = :grupaId)
              and (:terminId is null or t.id = :terminId)
              and (:zadatakId is null or z.id = :zadatakId)
            """)
    List<Rad> findByPredmetIdAndFilters(@Param("predmetId") Long predmetId,
                                      @Param("status") StatusRada status,
                                      @Param("grupaId") Long grupaId,
                                      @Param("terminId") Long terminId,
                                      @Param("zadatakId") Long zadatakId);
}
