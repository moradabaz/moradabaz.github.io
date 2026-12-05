---
title: "Going from Software Engineering Skills to Data Engineering"
description: "I spent years as a backend developer following SOLID, DRY, and clean architecture. Then I moved into Data Engineering and quietly stopped being a software engineer. Here's how that happened, and what it took to notice."
pubDate: 2026-09-15
author: "Morad Abaz"
category: "My Journey as a Data Engineer"
tags: ["Data Engineering", "Software Engineering", "Career", "PySpark"]
---

In 2023, after several years as a software engineer, I decided to move into data engineering. During my degree, I had been interested in data science and imagined pursuing a career in that field. Over time, I realised that what I particularly enjoyed was cleaning and transforming data: reshaping tables, combining columns, comparing sources, and preparing information so it could be used.

A small project involving sensor data from holiday apartments helped me recognise that interest more clearly. I enjoyed building the service that collected, transformed, and delivered the data, which led me to explore data engineering as a career.

I applied for a junior data engineering role, prepared to accept a lower salary to change specialities. My programming experience was relevant to the position, and I expected to build on it while learning AWS and the tools of data engineering. What I hadn't expected was to gradually stop applying practices I already knew.

## How it happened without me noticing

In backend development, shared libraries, dependency injection, testing, and clear responsibilities were familiar parts of my work. When I started building data pipelines, however, I began producing Python scripts as quick prototypes, copying and adapting code as new requirements appeared.

Over time, I found myself with more than seventy files in production. Iceberg configuration appeared across multiple scripts, business constants were duplicated, and I was relying on `print()` statements instead of structured logging. Data validation before writing to production tables was also missing.

The problem became particularly noticeable when I needed to revisit some logic: finding the right file was difficult, and similar code appeared in several places.

## The mindset shift I hadn't noticed

I had started treating each job as an individual script, paying less attention to how the growing codebase fitted together. The pipelines ran, while the effort required to understand and maintain them kept increasing.

Looking through the repository made that gap clear. Much of what I needed to address was familiar from software development, especially duplication and the lack of modularity.

## Bringing the engineering practices back

I started refactoring the codebase, bringing familiar software engineering practices into my Spark jobs. The changes included:

- **Modularising the jobs:** moving reusable logic into functions and separate Python modules, giving each part a clearer responsibility.
- **Reducing duplication:** centralising shared configuration, such as the Iceberg catalogue settings, and business constants that had been copied across scripts.
- **Adding audit columns:** including `_ingested_at` and `_job_run_id` to help trace when data was ingested and which job run produced it.
- **Introducing data validation:** checking row counts and adding data quality assertions before writing to production tables.
- **Using structured logging:** replacing `print()` statements with logging that included run IDs and row counts, making it easier to investigate what happened during execution.

These changes addressed the problems I was encountering when navigating and maintaining the repository, while prompting me to study how software engineering practices fitted the needs of data pipelines.

Alongside this work, I read Ralph Kimball's work on dimensional modelling and Martin Kleppmann's *Designing Data-Intensive Applications*, exploring both the organisation of analytical data and the design trade-offs behind data systems. [Kimball Group](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/), [Designing Data-Intensive Applications](https://martin.kleppmann.com/2017/03/27/designing-data-intensive-applications.html)

## What I learned from the transition

If you are moving from software development into data engineering, your previous experience gives you practices worth carrying into the new role. In my case, learning new tools absorbed my attention while familiar engineering habits gradually slipped out of my work.

The growing collection of scripts helped me recognise that gap. Moving into data engineering meant learning new things, noticing when I had stopped applying what I already knew, and bringing it back.
