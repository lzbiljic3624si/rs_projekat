package com.inzinjeri.rs_projekat.repositories;

import com.inzinjeri.rs_projekat.model.PoeniNaLiniji;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface PoeniNaLinijiRepository extends JpaRepository<PoeniNaLiniji, Long> {
    List<PoeniNaLiniji> findByRad_IdOrderByPutanjaFajlaAscBrojLinijeAsc(Long radId);
}
