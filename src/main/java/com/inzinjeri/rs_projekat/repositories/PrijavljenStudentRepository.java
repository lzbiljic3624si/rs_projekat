package com.inzinjeri.rs_projekat.repositories;

import com.inzinjeri.rs_projekat.model.PrijavljenStudent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

/** Baza spiskova prijavljenih za predmet, rok i grupu. */
public interface PrijavljenStudentRepository extends JpaRepository<PrijavljenStudent, Long> {
    @Query("select ps from PrijavljenStudent ps where ps.student.email = :emailStudenta")
    List<PrijavljenStudent> getStudentByEmail (
            @Param("emailStudenta") String emailStudenta
    );

    boolean existsByStudent_IdAndGrupa_Id(Long studentId, Long grupaId);

    boolean existsByGrupa_Id(Long grupaId);

    boolean existsByStudent_Id(Long studentId);

    List<PrijavljenStudent> findByGrupa_Id(Long grupaId);

    List<PrijavljenStudent> findByGrupa_Termin_Id(Long terminId);

    List<PrijavljenStudent> findByPredmet_IdAndRok_Id(Long predmetId, Long rokId);

    List<PrijavljenStudent> findByGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(Long predmetId, Long rokId);

    boolean existsByStudent_IdAndPredmet_IdAndRok_Id(Long studentId, Long predmetId, Long rokId);

    boolean existsByStudent_IdAndGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(Long studentId, Long predmetId, Long rokId);

}
